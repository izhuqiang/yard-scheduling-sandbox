import os
from pathlib import Path
from alembic import command
from alembic.config import Config
from sqlalchemy import (
    JSON,
    Column,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    UniqueConstraint,
    create_engine,
    event,
)
from sqlalchemy.pool import NullPool

ROOT = Path(__file__).resolve().parents[2]
meta = MetaData()
snapshots = Table(
    "scenario_snapshot",
    meta,
    Column("id", String, primary_key=True),
    Column("parent", ForeignKey("scenario_snapshot.id")),
    Column("data", JSON, nullable=False),
)
runs = Table(
    "run",
    meta,
    Column("id", String, primary_key=True),
    Column("snapshot", ForeignKey("scenario_snapshot.id"), nullable=False),
    Column("created", String, nullable=False),
    Column("status", String, nullable=False),
    Column("params", JSON, nullable=False),
    Column("error", String),
    Column("window", Integer),
)
plans = Table(
    "plan",
    meta,
    Column("id", Integer, primary_key=True),
    Column("run", ForeignKey("run.id"), nullable=False),
    Column("label", String, nullable=False),
    Column("summary", JSON, nullable=False),
    UniqueConstraint("run", "label"),
)
assignments = Table(
    "operation_assignment",
    meta,
    Column("id", Integer, primary_key=True),
    Column("plan", ForeignKey("plan.id"), nullable=False),
    Column("job", String),
    Column("start", Integer),
    Column("end", Integer),
    Column("bay", String),
    Column("crew", String),
)
events = Table(
    "simulation_event",
    meta,
    Column("id", Integer, primary_key=True),
    Column("plan", ForeignKey("plan.id"), nullable=False),
    Column("time", Integer),
    Column("seq", Integer),
    Column("vehicle", String),
    Column("location", String),
    Column("action", String),
    Column("job", String),
    Column("end", Integer),
)
Index("ix_replay", events.c.plan, events.c.time, events.c.seq)


def connect():
    path = Path(os.environ.get("YARD_DB", ROOT / "var" / "yard.sqlite3")).resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine("sqlite:///" + path.as_posix(), poolclass=NullPool)

    @event.listens_for(engine, "connect")
    def configure(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=5000")

    with engine.begin() as conn:
        conn.exec_driver_sql("PRAGMA journal_mode=WAL")
        # sqlite3's legacy transaction mode otherwise autocommits individual DDL.
        conn.exec_driver_sql("BEGIN IMMEDIATE")
        cfg = Config()
        cfg.set_main_option("script_location", str(ROOT / "backend" / "migrations"))
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "head")
    return engine
