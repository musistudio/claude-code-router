//! SQLite schema and body layout shared with RequestLogStore. Use the same
//! connection as usage_events so a desktop backfill cannot race the writer.
use super::*;
use observe::{Event, Policy, Sample};
use rusqlite::{Connection, params};
use std::{fs, io::Write, path::Path};
const SCHEMA: &str = include_str!("request-logs.sql");

pub struct Store {
    dir: PathBuf,
    cutoff: String,
    policy: Policy,
}
impl Store {
    pub fn open(db: &mut Connection, path: &Path, policy: Policy) -> Result<Self, config::Failure> {
        db.execute(
            "ATTACH DATABASE ? AS logs",
            [path
                .with_file_name("request-logs.sqlite")
                .to_str()
                .ok_or("invalid log path")?],
        )?;
        db.execute_batch(
            "PRAGMA logs.journal_mode=WAL; PRAGMA logs.synchronous=NORMAL; PRAGMA foreign_keys=ON;",
        )?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        tx.execute_batch(SCHEMA)?;
        // Derive additive migrations from the same definitions used for a new DB.
        for table in [
            "request_logs",
            "request_route_traces",
            "request_log_pending_updates",
        ] {
            let fields = tx
                .prepare(&format!("PRAGMA logs.table_info({table})"))?
                .query_map([], |r| r.get::<_, String>(1))?
                .collect::<rusqlite::Result<BTreeSet<_>>>()?;
            let (_, ddl) = SCHEMA.split_once(&format!("logs.{table} (")).unwrap();
            for column in ddl
                .split_once(");")
                .unwrap()
                .0
                .lines()
                .map(|s| s.trim().trim_end_matches(','))
            {
                let Some((name, kind)) = column.split_once(' ') else {
                    continue;
                };
                if fields.contains(name) || name == "FOREIGN" || kind.contains("PRIMARY KEY") {
                    continue;
                }
                let default = if kind == "TEXT NOT NULL" {
                    " DEFAULT ''"
                } else {
                    ""
                };
                tx.execute_batch(&format!(
                    "ALTER TABLE logs.{table} ADD COLUMN {column}{default}"
                ))?;
            }
            if table == "request_logs" && !fields.contains("gateway_status_code") {
                tx.execute_batch("UPDATE logs.request_logs SET gateway_status_code=status_code,gateway_ok=ok,gateway_error=error")?;
            }
        }
        tx.execute_batch(include_str!("request-log-indexes.sql"))?;
        tx.execute_batch(include_str!("agent-history.sql"))?;
        tx.commit()?;
        let mut store = Self {
            dir: path.with_file_name("request-log-bodies"),
            cutoff: String::new(),
            policy,
        };
        store.prune(db)?;
        Ok(store)
    }
    pub fn prune(&mut self, db: &mut Connection) -> rusqlite::Result<()> {
        let cutoff = (chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now()) - chrono::Duration::days(self.policy.retention_days))
            .format("%Y-%m-%dT%H:%M:00.000Z")
            .to_string();
        if cutoff == self.cutoff {
            return Ok(());
        }
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut refs = BTreeSet::new();
        {
            let mut stmt=tx.prepare("SELECT request_body_ref,response_body_ref FROM logs.request_logs WHERE source_usage_id IS NULL AND created_at<?")?;
            let mut rows = stmt.query([&cutoff])?;
            while let Some(row) = rows.next()? {
                for i in 0..2 {
                    let file: String = row.get(i)?;
                    if file.len() > 2
                        && file
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
                    {
                        refs.insert(file);
                    }
                }
            }
        }
        tx.execute(
            "DELETE FROM logs.request_logs WHERE source_usage_id IS NULL AND created_at<?",
            [&cutoff],
        )?;
        tx.execute(
            "DELETE FROM logs.agent_history WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days')",
            [],
        )?;
        let mut expired = vec![];
        for file in refs {
            let used:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM logs.request_logs WHERE request_body_ref=?1 OR response_body_ref=?1) OR EXISTS(SELECT 1 FROM logs.request_log_pending_updates WHERE instr(update_json,?1)>0)",[&file],|r|r.get(0))?;
            if !used {
                expired.push(file)
            }
        }
        tx.commit()?;
        for file in expired {
            let _ = fs::remove_file(self.dir.join(&file[..2]).join(file));
        }
        self.cutoff = cutoff;
        Ok(())
    }
    fn externalize(&self, s: &mut Sample) -> std::io::Result<()> {
        if s.bytes.len() <= 160 * 1024 || !s.file.is_empty() {
            return Ok(());
        }
        let file = config::id();
        let dir = self.dir.join(&file[..2]);
        fs::create_dir_all(&dir)?;
        let path = dir.join(&file);
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut out = options.open(&path)?;
        if let Err(e) = out.write_all(&s.bytes) {
            let _ = fs::remove_file(path);
            return Err(e);
        }
        s.file = file;
        Ok(())
    }
    pub fn prepare(&self, e: &mut Event) {
        if e.log.is_none() {
            return;
        }
        for s in [&mut e.wire.request, &mut e.wire.response] {
            if let Err(err) = self.externalize(s) {
                eprintln!("miwu log sidecar failed, using inline preview: {err}");
                s.bytes.truncate(160 * 1024);
            }
        }
    }
    pub fn insert(
        &self,
        db: &Connection,
        e: &Event,
        cost: Option<f64>,
        pricing: &str,
    ) -> rusqlite::Result<()> {
        let Some(log) = &e.log else { return Ok(()) };
        let w = &e.wire;
        let req = &w.request;
        let res = &w.response;
        let sig = &w.signals;
        let ok = (200..400).contains(&e.status);
        let [input, output, read, write, total] = sig.counts;
        let hops = &log.hops;
        let truncated = log.attempts > hops.iter().filter(|v| v["kind"] == "attempt").count();
        // Older traces repeated the ingress fields here. Only mark snapshots
        // observed at dispatch, never a request rejected before reaching it.
        let mut final_snapshot = json!({"method":e.method,"url":e.path,"headers":{},"bodySizeBytes":req.size,"bodyTruncated":req.size>0,"routing":{"provider":e.provider,"model":e.model}});
        if w.upstream_headers.is_object() {
            final_snapshot["headers"] = w.upstream_headers.clone();
            final_snapshot["headerSource"] = json!("upstream");
        }
        let mut trace = json!({"version":2,"complete":true,"truncated":truncated,"hopCount":hops.len(),"attemptCount":log.attempts,"hops":hops,"ingressSnapshot":log.ingress,"finalSnapshot":final_snapshot});
        if !log.selection.is_null() {
            trace["selection"] = log.selection.clone();
        }
        db.prepare_cached("INSERT INTO logs.request_logs(
            created_at,completed_at,request_id,event_id,client,method,path,url,provider,credential_id,credential_chain,
            model,requested_model,resolved_model,response_model,route_trace_version,route_hop_count,route_attempt_count,route_trace_truncated,
            is_stream,status_code,ok,gateway_status_code,gateway_ok,gateway_error,gateway_body_capture_policy,gateway_body_capture_max_bytes,
            duration_ms,input_tokens,output_tokens,reasoning_tokens,cache_read_tokens,cache_write_tokens,total_tokens,cost_usd,pricing_json,
            request_headers,response_headers,request_body_text,request_body_content_type,request_body_size_bytes,request_body_truncated,request_body_ref,
            response_body_text,response_body_content_type,response_body_size_bytes,response_body_truncated,response_body_ref,stream_metrics_json,error,agent_analysis,api_key_name)
            VALUES(?1,?2,?3,?3,?4,?5,?6,?6,?7,?8,?9,?10,?11,?10,?12,2,?13,?14,?15,?16,?17,?18,?19,?18,?20,?21,?22,
            ?23,?24,?25,?26,?27,?28,?29,?30,?31,?32,?33,?34,?35,?36,?37,?38,?39,?40,?41,?42,?43,?44,?20,?45,?46)")?
            .execute(params![e.created,e.completed,e.id,e.client,e.method,e.path,e.provider,e.credential,
                hops.iter().filter_map(|v|v["target"]["credentialId"].as_str().filter(|s|!s.is_empty())).collect::<Vec<_>>().join(","),
                e.model,e.logical,sig.response_model,hops.len() as i64,log.attempts as i64,truncated,sig.stream,e.status,ok,log.gateway_status,sig.error,self.policy.capture,self.policy.limit as i64,
                e.ms as i64,input,output,sig.reasoning,read,write,total,cost,pricing,log.request_headers.to_string(),w.headers.to_string(),
                preview(req),req.mime,req.size as i64,req.size>req.bytes.len(),req.file,preview(res),res.mime,res.size as i64,res.size>res.bytes.len(),res.file,log.metrics,self.policy.enabled,
                log.selection["profile"]["name"].as_str().unwrap_or(&log.api_key_name)])?;
        let id = db.last_insert_rowid();
        db.prepare_cached("INSERT INTO logs.request_route_traces(request_log_id,request_id,version,ingress_snapshot_json,final_snapshot_json,hop_count,attempt_count,truncated,trace_json)
            VALUES(?,?,2,?,?,?,?,?,?)")?.execute(params![id,e.id,log.ingress.to_string(),final_snapshot.to_string(),hops.len() as i64,log.attempts as i64,truncated,trace.to_string()])?;
        for h in hops {
            db.prepare_cached("INSERT INTO logs.request_route_hops(
                request_log_id,request_id,seq,phase,name,kind,attempt_no,started_offset_ms,duration_ms,status,
                target_json,outcome_json,decision_json,changes_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")?
                .execute(params![
                    id,e.id,h["seq"].as_i64(),h["phase"].as_str(),h["name"].as_str(),h["kind"].as_str(),
                    h["attempt"].as_i64(),h["startedOffsetMs"].as_i64(),h["durationMs"].as_i64(),h["status"].as_str(),
                    h["target"].to_string(),object_json(&h["outcome"]),object_json(&h["decision"]),h["changes"].to_string()
                ])?;
        }
        Ok(())
    }
}
fn object_json(v: &Value) -> String {
    if v.is_object() {
        v.to_string()
    } else {
        "{}".into()
    }
}
fn preview(sample: &Sample) -> String {
    let len = if sample.file.is_empty() {
        sample.bytes.len()
    } else {
        8192
    };
    String::from_utf8_lossy(&sample.bytes[..len]).into_owned()
}
