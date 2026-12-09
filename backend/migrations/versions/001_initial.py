from alembic import op
import sqlalchemy as sa

revision = "001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "scenario_snapshot",
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("parent", sa.String, sa.ForeignKey("scenario_snapshot.id")),
        sa.Column("data", sa.JSON, nullable=False),
    )
    op.create_table(
        "run",
        sa.Column("id", sa.String, primary_key=True),
        sa.Column(
            "snapshot", sa.String, sa.ForeignKey("scenario_snapshot.id"), nullable=False
        ),
        sa.Column("created", sa.String, nullable=False),
        sa.Column("status", sa.String, nullable=False),
        sa.Column("params", sa.JSON, nullable=False),
        sa.Column("error", sa.String),
        sa.Column("window", sa.Integer),
    )
    op.create_table(
        "plan",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("run", sa.String, sa.ForeignKey("run.id"), nullable=False),
        sa.Column("label", sa.String, nullable=False),
        sa.Column("summary", sa.JSON, nullable=False),
        sa.UniqueConstraint("run", "label"),
    )
    op.create_table(
        "operation_assignment",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("plan", sa.Integer, sa.ForeignKey("plan.id"), nullable=False),
        sa.Column("job", sa.String),
        sa.Column("start", sa.Integer),
        sa.Column("end", sa.Integer),
        sa.Column("bay", sa.String),
        sa.Column("crew", sa.String),
    )
    op.create_table(
        "simulation_event",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("plan", sa.Integer, sa.ForeignKey("plan.id"), nullable=False),
        sa.Column("time", sa.Integer),
        sa.Column("seq", sa.Integer),
        sa.Column("vehicle", sa.String),
        sa.Column("location", sa.String),
        sa.Column("action", sa.String),
        sa.Column("job", sa.String),
        sa.Column("end", sa.Integer),
    )
    op.create_index("ix_replay", "simulation_event", ["plan", "time", "seq"])


def downgrade():
    for table in (
        "simulation_event",
        "operation_assignment",
        "plan",
        "run",
        "scenario_snapshot",
    ):
        op.drop_table(table)
