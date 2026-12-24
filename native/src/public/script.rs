//! The same vendored QuickJS runtime as RestAI. Only legacy user scripts
//! need a VM. The scheduler and hooks run in Rust, outside the VM.
use super::pipe::Result;
use super::*;
use rquickjs::{Context, Promise, Runtime, prelude::Func};
use std::{
    fs,
    io::{Read, Write},
    time::Instant,
};
use tokio::sync::{Mutex, Semaphore};

static SLOTS: Semaphore = Semaphore::const_new(32);
#[derive(Default)]
pub struct Worker(Arc<Mutex<Option<Context>>>);
impl Worker {
    pub async fn ask(&self, msg: Value, ms: u64) -> Result<Value> {
        let deadline = Instant::now() + Duration::from_millis(ms.clamp(1, 30000));
        let state = self.0.clone();
        tokio::time::timeout_at(deadline.into(), async move {
            let mut guard = state.lock_owned().await;
            let slot = SLOTS.acquire().await?;
            tokio::task::spawn_blocking(move || -> Result<Value> {
                let _slot = slot;
                if Instant::now() >= deadline {
                    return Err("script timed out".into());
                }
                if guard.is_none() {
                    *guard = Some(context()?);
                }
                let ctx = guard.as_ref().unwrap();
                ctx.runtime()
                    .set_interrupt_handler(Some(Box::new(move || Instant::now() >= deadline)));
                let result = execute(&msg, ctx);
                if Instant::now() >= deadline {
                    return Err("script timed out".into());
                }
                result
            })
            .await?
        })
        .await?
    }
}
pub fn source(path: &str) -> Result<String> {
    let mut code = String::new();
    let path = if let Some(rest) = path.strip_prefix("~/") {
        PathBuf::from(std::env::var("HOME")?).join(rest)
    } else {
        PathBuf::from(path)
    };
    fs::File::open(path)?
        .take(5 * 1024 * 1024 + 1)
        .read_to_string(&mut code)?;
    if code.len() > 5 * 1024 * 1024 || code.trim().is_empty() {
        return Err("invalid script size".into());
    }
    Ok(code)
}
fn operation(name: &str, a: &Value) -> Result<Value> {
    const FILE_MAX: u64 = 1024 * 1024;
    let arg = a[0].as_str().ok_or("expected a string")?;
    let path = if let Some(suffix) = arg.strip_prefix("~/") {
        PathBuf::from(std::env::var("HOME")?).join(suffix)
    } else {
        PathBuf::from(arg)
    };
    Ok(match name {
        "env" => json!(std::env::var(arg).ok()),
        "fs.exists" => json!(path.exists()),
        "fs.readText" | "fs.readJson" => {
            let mut data = String::new();
            fs::File::open(path)?
                .take(FILE_MAX + 1)
                .read_to_string(&mut data)?;
            if data.len() > FILE_MAX as usize {
                return Err("file too large".into());
            }
            if name == "fs.readJson" {
                serde_json::from_str(&data)?
            } else {
                json!(data)
            }
        }
        "fs.stat" => {
            let m = path.metadata()?;
            let time: chrono::DateTime<chrono::Utc> = m.modified()?.into();
            json!({"size":m.len(),"isFile":m.is_file(),"isDirectory":m.is_dir(),"modifiedAt":time.to_rfc3339()})
        }
        "fs.list" => {
            let mut items = vec![];
            for entry in fs::read_dir(path)? {
                let entry = entry?;
                if items.len() >= 256 {
                    return Err("directory too large".into());
                }
                let t = entry.file_type()?;
                items.push(json!({"name":entry.file_name().to_string_lossy(),"isFile":t.is_file(),"isDirectory":t.is_dir(),"isSymbolicLink":t.is_symlink()}));
            }
            Value::Array(items)
        }
        "fs.writeText" | "fs.writeJson" | "fs.append" => {
            let data = if name == "fs.writeJson" {
                serde_json::to_string_pretty(&a[1])? + "\n"
            } else {
                a[1].as_str().ok_or("expected string")?.to_owned()
            };
            if data.len() > FILE_MAX as usize {
                return Err("file too large".into());
            }
            fs::OpenOptions::new()
                .create(true)
                .write(true)
                .append(name == "fs.append")
                .truncate(name != "fs.append")
                .open(path)?
                .write_all(data.as_bytes())?;
            Value::Null
        }
        "fetch" => {
            let opts = &a[1];
            let url = reqwest::Url::parse(arg)?;
            if !matches!(url.scheme(), "http" | "https") {
                return Err("expected http(s)".into());
            }
            let method = opts["method"]
                .as_str()
                .unwrap_or("GET")
                .to_ascii_uppercase()
                .parse()?;
            let mut req = reqwest::blocking::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(30))
                .build()?
                .request(method, url);
            if let Some(headers) = opts["headers"].as_object() {
                for (name, value) in headers {
                    if let Some(s) = value.as_str() {
                        req = req.header(name, s);
                    }
                }
            }
            if let Some(body) = opts["body"].as_str() {
                if body.len() > 256 * 1024 {
                    return Err("body too large".into());
                }
                req = req.body(body.to_string());
            }
            let res = req.send()?;
            let status = res.status();
            let headers: HashMap<_, _> = res
                .headers()
                .iter()
                .filter_map(|(k, v)| Some((k.to_string(), v.to_str().ok()?.to_owned())))
                .collect();
            let mut text = String::new();
            res.take(FILE_MAX + 1).read_to_string(&mut text)?;
            if text.len() > FILE_MAX as usize {
                return Err("response too large".into());
            }
            json!({"status":status.as_u16(),"statusText":status.canonical_reason(),"ok":status.is_success(),"headers":headers,"url":arg,"body":text,"redirected":false})
        }
        _ => return Err("unsupported script API".into()),
    })
}
fn context() -> Result<Context> {
    let rt = Runtime::new()?;
    rt.set_memory_limit(64 * 1024 * 1024);
    rt.set_max_stack_size(512 * 1024);
    let ctx = Context::full(&rt)?;
    ctx.with(|js| -> rquickjs::Result<()> {
        js.globals().set(
            "__call",
            Func::from(|name: String, args: String| -> Option<String> {
                let args = serde_json::from_str(&args).ok()?;
                operation(&name, &args).ok().map(|v| v.to_string())
            }),
        )?;
        js.eval::<(), _>(PRELUDE)
    })?;
    Ok(ctx)
}
// Only compatibility bindings live here. Routing, plugin order, permissions,
// transport, retries and tool execution are implemented by the Rust host.
const PRELUDE: &str = r#"
function __host(k,a){const s=__call(k, JSON.stringify(a));if(s==null)throw Error('gateway API failed');return JSON.parse(s)}
const freeze = o => {if(o && typeof o==='object' && !Object.isFrozen(o)){Object.freeze(o);Object.values(o).forEach(freeze)}return o};
const fs = Object.fromEntries(['readText','readJson','writeText','writeJson','exists','stat','list'].map(k=>[k,(...a)=>__host('fs.'+k,a)]));
const api = freeze({
 fs:Object.fromEntries(Object.entries(fs).map(([key,fn])=>[key,async (...args)=>fn(...args)])),
 env:name=>__host('env',[name])??undefined,fetch:async (...args)=>__host('fetch',args),
 hash(s){s=String(s);let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);return h>>>0}});
const console={log(){},warn(){},info(){},debug(){},error(){}};
function require(name){
 if(name==='node:fs'||name==='fs')return {readFileSync:fs.readText,writeFileSync:fs.writeText,existsSync:fs.exists,appendFileSync:(...a)=>__host('fs.append',a)};
 throw Error('Unsupported runtime module');
}
class Response{constructor(body,options={}){this.body=body;this.status=options.status??200;this.headers=options.headers??{}}
 static json(body,options){return new Response(JSON.stringify(body),options)}}
const components=[], registry=new Map();
async function register(factory,ctx){
 let mod=factory.createGatewayPlugin??factory.default??factory;
 const plugin=typeof mod==='function'?await mod({...ctx,logger:console}):mod;
 if(!plugin||typeof plugin!=='object')throw Error('invalid plugin');
 const meta=[];
 function add(kind,item){
   if(!item||item.enabled===false)return;
   if(!registry.has(item)){registry.set(item,components.length);components.push(item)}
   const methods=['init','ready','health','beforeAuth','beforeRouting','beforePrecheck','afterPrecheck','transform','resolve','authenticate','transformRequest','transformResponse','publish','append','drain','flush','close','handler','toStandardRequest','fromStandardResponse','buildRequestFromStandard','toStandardResponse','isStreamingRequest'].filter(k=>typeof item[k]==='function');
   meta.push({id:registry.get(item),kind,methods,...Object.fromEntries(['key','provider','providerName','sourceRoutes','sourceAdapters','models','stage','execution','delivery','path','method','routes','providerTypes'].map(k=>[k,item[k]]))});
 }
 add('root',plugin);
 for(const kind of ['requestHooks','requestTransforms','routeResolvers','providerHooks','providerPlugins','responseHooks','streamHooks','billingEventHooks','billingPublishers','billingOutboxes','eventPublishers','eventOutboxes','httpRoutes','sourceAdapters','targetAdapters']){
   for(const item of plugin[kind]??[])add(kind,item);
 }
 return {meta,providers:plugin.providers,profiles:plugin.virtualModelProfiles};
}
async function invoke(m) {
 const obj=components[m.id],a=m.args,ctx=a[0];
 if(ctx && m.method==='handler'){
   const result={headers:{}};
   ctx.reply={headers(map){Object.assign(result.headers,map);return this},code(n){result.status=n;return this},header(k,v){result.headers[k]=v;return this},send(data){result.data=data;return this}};
   const v=await obj[m.method](...a);
   if(result.data===undefined)result.data=v;
   return result;
 }
 if(ctx?.upstreamResponse)ctx.upstreamResponse=new Response(ctx.upstreamResponse.body,ctx.upstreamResponse);
 return await obj[m.method](...a);
}
"#;
fn execute(msg: &Value, ctx: &Context) -> Result<Value> {
    let input = serde_json::to_string(msg).expect("JSON");
    let expression = match msg["op"].as_str() {
        Some("script") => format!(
            "(async(input,api)=>{{'use strict';\n{}\n}})(freeze(m.input),api)",
            msg["source"].as_str().unwrap_or_default()
        ),
        Some("load" | "custom") => {
            let source = msg["source"]
                .as_str()
                .unwrap_or_default()
                .replacen("export default ", "module.exports = ", 1)
                .replacen(
                    "export async function createGatewayPlugin",
                    "module.exports.createGatewayPlugin = async function createGatewayPlugin",
                    1,
                )
                .replacen(
                    "export function createGatewayPlugin",
                    "module.exports.createGatewayPlugin = function createGatewayPlugin",
                    1,
                );
            let module = format!(
                "(()=>{{const module={{exports:{{}}}},exports=module.exports;\n{source}\nreturn module.exports;}})()"
            );
            if msg["op"] == "load" {
                format!("register({module},m.ctx)")
            } else {
                format!(
                    "(async()=>{{m.input.log=console;let model=await ({module})(m.input,m.config,{{}});return {{model,body:m.input.body}}}})()"
                )
            }
        }
        _ => "invoke(m)".to_string(),
    };
    let code = format!(
        "(async m=>JSON.stringify((await ({expression}))??null))(JSON.parse({}))",
        json!(input)
    );
    let raw = ctx
        .with(|js| -> rquickjs::Result<String> { js.eval::<Promise, _>(code)?.finish::<String>() })
        .map_err(|_| "QuickJS extension failed")?;
    Ok(serde_json::from_str(&raw)?)
}
