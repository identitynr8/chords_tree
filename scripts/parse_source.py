import csv
from pathlib import Path

METADATA_FIELDS = ['release_date', 'genres', 'decade', 'rock_genre', 'artist_id', 'main_genre', 'spotify_song_id', 'spotify_artist_id']


def read_csv_rows(csv_path: Path):
    """Read rows from a CSV file and return a list of dicts.

    Returns:
        A tuple of (header, rows) where header is a list of fieldnames and
        rows is a list of dicts for each record.
    """
    with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f, delimiter=",")
        header = list(reader.fieldnames or [])
        rows = list(reader)
    return header, rows


def augment_chords(chords: list[str]) -> list[dict]:
    out = []

    song_part = None

    for chord in chords:
        if chord.startswith("<"):
            song_part = chord
        else:
            out.append({'chord': chord, 'song_part': song_part})

    return out



def extract_ngrams(rows: list[dict], n: int):
    with open(f'../data/{n}-grams.csv', 'w', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=METADATA_FIELDS + [f'{n}-gram', 'song_parts'])
        writer.writeheader()

        counter = 0
        for row in rows:
            counter += 1
            if counter % 1000 == 0:
                print(n, counter)

            chords = row["chords"].split(" ")

            chords = augment_chords(chords)

            data = {f: row[f] for f in METADATA_FIELDS}

            data['song_parts'] = []
            data[f'{n}-gram'] = []

            for ix in range(len(chords)- n + 1):

                data[f'{n}-gram'].append(chords[ix]['chord'])
                if chords[ix]['song_part'] is not None and chords[ix]['song_part'] not in data['song_parts']:
                    data['song_parts'].append(chords[ix]['song_part'])

                for jx in range(ix+1, len(chords)):

                    data[f'{n}-gram'].append(chords[jx]['chord'])
                    if chords[jx]['song_part'] is not None and chords[jx]['song_part'] not in data['song_parts']:
                        data['song_parts'].append(chords[jx]['song_part'])

                    if len(data[f'{n}-gram']) == n:
                        data[f'{n}-gram'] = ' '.join(data[f'{n}-gram'])
                        data['song_parts'] = ' '.join(data['song_parts'])
                        # print(data)
                        writer.writerow(data)

                        data[f'{n}-gram'] = []
                        data['song_parts'] = []

                        break


def main():

    project_root = Path(__file__).resolve().parent.parent
    csv_path = project_root / "data" / "chordonomicon_v2.csv"

    header, rows = read_csv_rows(csv_path)

    # Basic output: show header and a small sample with a count summary
    print(f"Loaded CSV: {csv_path}")
    print(f"Columns ({len(header)}): {header}")
    print(f"Total rows: {len(rows)}")

    sample_count = min(5, len(rows))
    if sample_count:
        print("Sample rows:")
        for i in range(sample_count):
            print(f"  {i+1}:", rows[i])

    #extract_ngrams(rows, n=9)
    #extract_ngrams(rows, n=10)
    #extract_ngrams(rows, n=11)
    extract_ngrams(rows, n=12)


if __name__ == "__main__":
    main()
    
    