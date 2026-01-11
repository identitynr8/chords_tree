import json
import duckdb
from pathlib import Path

def create_file():
    # Define the path to the database
    project_root = Path(__file__).resolve().parent.parent
    db_path = project_root / "identifier.db"
    
    if not db_path.exists():
        print(f"Error: Database file not found at {db_path}")
        return

    print(f"Connecting to database: {db_path}")
    
    # Connect to the DuckDB database in read-only mode to avoid some locking issues
    # though it might still fail if exclusively locked.
    try:
        conn = duckdb.connect(database=str(db_path), read_only=True)
    except Exception as e:
        print(f"Could not connect to database: {e}")
        return

    try:
        # Check if the chords table exists
        data = conn.execute("select chord, continuations from chords").fetchall()

        out  = {r[0]: json.loads(r[1]) for r in data}

        with open(project_root / "chords.json", "w") as f:
            json.dump(out, f)

    except Exception as e:
        print(f"An error occurred during iteration: {e}")
    finally:
        conn.close()

if __name__ == "__main__":
    create_file()
