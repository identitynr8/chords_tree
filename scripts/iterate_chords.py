import json
import duckdb
from pathlib import Path

def iterate_chords():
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
        conn = duckdb.connect(database=str(db_path), read_only=False)
    except Exception as e:
        print(f"Could not connect to database: {e}")
        return

    try:
        # Check if the chords table exists
        tables = conn.execute("SHOW TABLES").fetchall()
        table_names = [t[0] for t in tables]
        
        if 'chords' not in table_names:
            print(f"Error: Table 'chords' not found in database. Available tables: {table_names}")
            return

        # Execute query to get all rows from chords table
        print("Iterating over rows in 'chords' table...")
        
        # Using a cursor to iterate over rows
        result = conn.execute("SELECT * FROM chords")
        
        # Get column names for better display
        column_names = [desc[0] for desc in result.description]
        print(f"Columns: {column_names}")
        
        rows = result.fetchall()
        print(rows)
        for row in rows:
            chord = row[0]
            j = {}
            for g in range(2, 13):
                # print(f"{chord} {g}")
                results = conn.execute(f'SELECT "{g}-gram" FROM "{g}_grams_no_dups_no_repeats_no_dimensions" where "{g}-gram" like \'{chord} %\' and counter > 20 order by counter desc limit 15').fetchall()
                # print(results)
                if len(results) > 0:
                    j[g] = [r[0] for r in results]
            if len(j) > 0:
                print(chord, j)
                conn.execute(f'update chords set continuations=\'{json.dumps(j)}\' where chord=\'{chord}\'')
                conn.commit()



    except Exception as e:
        print(f"An error occurred during iteration: {e}")
    finally:
        conn.close()

if __name__ == "__main__":
    iterate_chords()
