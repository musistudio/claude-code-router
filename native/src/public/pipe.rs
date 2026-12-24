//! Bounded JSON-RPC transport for stdio MCP servers.
use super::*;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

pub type Failure = Box<dyn std::error::Error + Send + Sync>;
pub type Result<T> = std::result::Result<T, Failure>;
pub struct Pipe {
    child: Child,
    input: ChildStdin,
    reader: BufReader<ChildStdout>,
    framed: bool,
    limit: usize,
}
impl Pipe {
    pub fn start(cmd: &mut Command, framed: bool, limit: usize) -> Result<Self> {
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let reader = BufReader::new(child.stdout.take().ok_or("no stdout")?);
        let input = child.stdin.take().ok_or("no stdin")?;
        Ok(Self {
            child,
            reader,
            input,
            framed,
            limit,
        })
    }
    pub async fn send(&mut self, msg: &Value) -> Result<()> {
        let data = serde_json::to_vec(msg)?;
        if data.len() > self.limit {
            return Err("RPC payload too large".into());
        }
        if self.framed {
            self.input
                .write_all(format!("Content-Length: {}\r\n\r\n", data.len()).as_bytes())
                .await?;
        }
        self.input.write_all(&data).await?;
        if !self.framed {
            self.input.write_all(b"\n").await?;
        }
        self.input.flush().await?;
        Ok(())
    }
    pub async fn recv(&mut self) -> Result<Value> {
        let mut data = Vec::new();
        if self.framed {
            let mut size = None;
            loop {
                data.clear();
                (&mut self.reader)
                    .take(8192)
                    .read_until(b'\n', &mut data)
                    .await?;
                if !data.ends_with(b"\n") {
                    return Err("invalid RPC headers".into());
                }
                let header = std::str::from_utf8(&data)?.trim();
                if header.is_empty() {
                    break;
                }
                if let Some((k, v)) = header.split_once(':')
                    && k.eq_ignore_ascii_case("content-length")
                {
                    size = Some(v.trim().parse::<usize>()?);
                }
            }
            data.resize(
                size.filter(|n| *n <= self.limit)
                    .ok_or("invalid RPC length")?,
                0,
            );
            self.reader.read_exact(&mut data).await?;
        } else {
            (&mut self.reader)
                .take(self.limit as u64 + 1)
                .read_until(b'\n', &mut data)
                .await?;
            if !data.ends_with(b"\n") {
                return Err("invalid RPC message".into());
            }
        }
        Ok(serde_json::from_slice(&data)?)
    }
    pub async fn stop(mut self) {
        let _ = self.input.shutdown().await;
        if tokio::time::timeout(Duration::from_millis(300), self.child.wait())
            .await
            .is_err()
        {
            let _ = self.child.kill().await;
        }
    }
}
