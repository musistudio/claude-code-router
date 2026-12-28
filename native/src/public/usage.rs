//! A single blocking writer owns SQLite. Reserve a slot before dispatch, so a
//! slow disk applies backpressure instead of losing records or growing the heap.
use super::*;
use observe::Event;
use rusqlite::{Connection, params};
use tokio::sync::mpsc;

pub struct Writer {
    pub tx: mpsc::Sender<Item>,
    join: std::thread::JoinHandle<()>,
}
impl Writer {
    pub fn open(
        path: &std::path::Path,
        policy: observe::Policy,
        mut catalog: pricing::Catalog,
    ) -> Result<Self, config::Failure> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?
        }
        let mut db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "NORMAL")?;
        // Older MIWU releases did not have the columns used by the newer indexes.
        // Serialize migrations before creating indexes and retain all previous rows.
        let migration = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        migration.execute_batch(include_str!("usage.sql"))?;
        let columns = migration
            .prepare("PRAGMA table_info(usage_events)")?
            .query_map([], |r| r.get::<_, String>(1))?
            .collect::<rusqlite::Result<BTreeSet<_>>>()?;
        for line in include_str!("usage.sql").lines().skip(1) {
            let Some((name, kind)) = line.trim().trim_end_matches(',').split_once(' ') else {
                continue;
            };
            if !columns.contains(name) && name != "id" {
                let default = if kind == "TEXT NOT NULL" {
                    " DEFAULT ''"
                } else {
                    ""
                };
                migration.execute_batch(&format!(
                    "ALTER TABLE usage_events ADD COLUMN {name} {kind}{default}"
                ))?;
                if name == "logical_model" {
                    migration.execute_batch("UPDATE usage_events SET logical_model=model")?;
                }
            }
        }
        migration.execute_batch(include_str!("usage-indexes.sql"))?;
        migration.commit()?;
        let mut logs = if policy.enabled {
            Some(logs::Store::open(&mut db, path, policy.clone())?)
        } else {
            None
        };
        let (tx, mut rx) = mpsc::channel::<Item>(if policy.enabled { 64 } else { 4096 });
        let weak = tx.downgrade();
        let join = std::thread::Builder::new()
            .name("miwu-observability".into())
            .spawn(move || {
                let mut events = Vec::with_capacity(256);
                let mut pending = vec![];
                while let Some(mut item) = rx.blocking_recv() {
                    loop {
                        match item {
                            Item::Prices(index) => {
                                catalog.update(index);
                                if let Err(e) =
                                    backfill(&mut db, &catalog, &pending, logs.is_some())
                                {
                                    eprintln!("miwu price update failed: {e}")
                                }
                                pending.clear();
                            }
                            Item::Batch(batch) => events.extend(batch),
                        }
                        if events.len() >= 256 {
                            break;
                        }
                        let Ok(next) = rx.try_recv() else { break };
                        item = next;
                    }
                    if let Some(store) = &mut logs {
                        if let Err(e) = store.prune(&mut db) {
                            eprintln!("miwu log cleanup failed: {e}")
                        }
                        for e in &mut events {
                            store.prepare(e)
                        }
                    }
                    if !events.is_empty() && catalog.expired() {
                        catalog.request(&weak)
                    }
                    for e in &events {
                        if e.wire.signals.counts[..4].iter().any(|v| *v > 0)
                            && catalog.lookup(e).is_none()
                        {
                            catalog.request(&weak);
                            if catalog.waiting() {
                                pending.push(Pending {
                                    id: e.id.clone(),
                                    provider: e.provider.clone(),
                                    model: e.model.clone(),
                                    counts: e.wire.signals.counts,
                                    hour: e.wire.signals.hour,
                                });
                            }
                        }
                    }
                    for n in 0..3 {
                        match save(&mut db, &events, &catalog, logs.as_ref()) {
                            Ok(()) => break,
                            Err(e)
                                if n < 2
                                    && matches!(
                                        e.sqlite_error_code(),
                                        Some(
                                            rusqlite::ErrorCode::DatabaseBusy
                                                | rusqlite::ErrorCode::DatabaseLocked
                                        )
                                    ) =>
                            {
                                std::thread::sleep(Duration::from_millis(100))
                            }
                            Err(e) => {
                                eprintln!("miwu observability write failed ({}): {e}", events.len());
                                break;
                            }
                        }
                    }
                    events.clear();
                }
            })?;
        Ok(Self { tx, join })
    }
    pub async fn close(self) {
        drop(self.tx);
        let _ = tokio::task::spawn_blocking(move || self.join.join()).await;
    }
}
pub enum Item {
    Batch(Vec<Event>),
    Prices(pricing::Index),
}
struct Pending {
    id: String,
    provider: String,
    model: String,
    counts: [i64; 5],
    hour: i64,
}
fn backfill(
    db: &mut Connection,
    catalog: &pricing::Catalog,
    pending: &[Pending],
    logs: bool,
) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    for p in pending {
        let Some(price) = catalog.remote(&p.provider, &p.model) else {
            continue;
        };
        let Some(cost) = price.amount(p.counts, p.hour) else {
            continue;
        };
        tx.prepare_cached("UPDATE usage_events SET cost_usd=?,cost_source=? WHERE request_id=? AND cost_usd IS NULL")?.execute(params![cost,price.source,p.id])?;
        if logs {
            tx.prepare_cached(
                "UPDATE logs.request_logs SET cost_usd=? WHERE request_id=? AND cost_usd IS NULL",
            )?
            .execute(params![cost, p.id])?;
        }
    }
    tx.commit()
}
fn save(
    db: &mut Connection,
    events: &[Event],
    catalog: &pricing::Catalog,
    logs: Option<&logs::Store>,
) -> rusqlite::Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    {
        let mut stmt=tx.prepare_cached("INSERT INTO usage_events(
            created_at,request_id,client,method,path,model,logical_model,provider,credential_id,status_code,duration_ms,
            input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,total_tokens,cost_usd,cost_source)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")?;
        for e in events {
            let price = catalog.lookup(e);
            let n = e.wire.signals.counts;
            let cost = price.and_then(|p| p.amount(n, e.wire.signals.hour));
            stmt.execute(params![
                e.created,
                e.id,
                e.client,
                e.method,
                e.path,
                e.model,
                e.logical,
                e.provider,
                e.credential,
                e.status,
                e.ms as i64,
                n[0],
                n[1],
                n[2],
                n[3],
                n[4],
                cost,
                price.map_or("", |p| p.source)
            ])?;
            if let Some(store) = logs {
                let metadata = price
                    .filter(|p| p.source == "custom")
                    .map(|p| p.metadata.to_string())
                    .unwrap_or_default();
                store.insert(&tx, e, cost, &metadata)?;
            }
        }
    }
    tx.commit()
}
