"""Enforce append-only task history in the database."""

from alembic import op

revision = "0002"
down_revision = "52f62617146d"
branch_labels = None
depends_on = None


def upgrade():
    if op.get_bind().dialect.name == "postgresql":
        op.execute("""CREATE FUNCTION prevent_history_changes() RETURNS trigger AS $$
            BEGIN RAISE EXCEPTION 'Task history is append-only'; END;
            $$ LANGUAGE plpgsql""")
        op.execute("""CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON activity_history
            FOR EACH ROW EXECUTE FUNCTION prevent_history_changes()""")
    else:
        for operation in ["UPDATE", "DELETE"]:
            op.execute(f"""CREATE TRIGGER history_no_{operation.lower()} BEFORE {operation} ON activity_history
                BEGIN SELECT RAISE(ABORT, 'Task history is append-only'); END""")


def downgrade():
    if op.get_bind().dialect.name == "postgresql":
        op.execute("DROP TRIGGER immutable_history ON activity_history")
        op.execute("DROP FUNCTION prevent_history_changes()")
    else:
        op.execute("DROP TRIGGER history_no_update")
        op.execute("DROP TRIGGER history_no_delete")
