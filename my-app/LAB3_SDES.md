# Contract #3: S-DES Feistel Inspector

Implemented files:

- `backend/crypto_logic/lab3_sdes.py`: standard S-DES key schedule, detailed decryption trace, Flask verification blueprint.
- `frontend/src/utils/sdes.js`: client-side S-DES implementation with the same trace structure.
- `frontend/src/pages/Lab3SDES.jsx` and `Lab3SDES.css`: English terminal UI, interactive bit mappings, S-box tables, stage navigation, editable answer fields, server verification.
- `backend/tests/test_lab3_sdes.py`: known vectors, independent integer encryption oracle, Python/JavaScript parity, API validation, application registration.

## Flask registration

Already added to `backend/app.py`:

```python
from crypto_logic.lab3_sdes import lab3_bp

app.register_blueprint(lab3_bp)
```

No new pip or npm dependencies are required. The backend uses the existing Flask installation; the inspector uses React and plain JavaScript. Python 3.10+ is required.

## Run

From `my-app/backend` in PowerShell:

```powershell
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe app.py
```

In a second terminal, from `my-app/frontend`:

```powershell
npm install
npm run dev
```

Open `http://localhost:5173`, sign in, and select **OPEN CONTRACT #3 // $750**. The card uses the cyan border and shared button dimensions of the other available contracts. Existing Vite configuration proxies `/api` to Flask.

## Mission workflow

1. Select **Load Mission Targets**, or enter any valid 10-bit key and 8-bit ciphertext.
2. Inspect P10, the separate half rotations, and P8. LS-2 operates on the LS-1 result.
3. Navigate through IP → Round 1 with K2 → SW → Round 2 with K1 → IP⁻¹. Hover or focus an output bit to see its source. S-box tables highlight the selected row and column.
4. Open **Submission** and enter your calculations, or select **Copy Inspected Values**. All answer fields remain editable.
5. Select **Verify Decryption**. Wrong answers return the first mismatched step; correct answers show the decrypted block, $750 reward, and flag.

Changing mission inputs clears answers and previous verification results. Editing answers clears the previous result. In-flight verification has a 15-second timeout and is aborted when leaving the page.

## API

`POST /api/lab3/verify-sdes`, with `Content-Type: application/json`:

```json
{
  "key": "1010000010",
  "ciphertext": "10111101",
  "user_k1": "10100100",
  "user_k2": "01000011",
  "user_ip": "01111110",
  "user_plaintext": "10001001"
}
```

Optional fields `user_round1`, `user_sw`, and `user_round2` are also checked when supplied. The React console submits all three, with mission values `01101110`, `11100110`, and `00010110` respectively.

- **200**: `success`, `message`, `reward: 750`, `flag: FLAG{feistel_sdes_bits_mastered}`, and `decrypted_text`.
- **400**: missing fields, malformed JSON, incorrect lengths, or non-binary input.
- **422**: valid bit strings with a calculation mismatch, e.g. `Mismatch detected in calculation step 2 (K2).`

`decrypted_text` is the final 8-bit binary plaintext. An arbitrary single block need not represent printable text. Leading zeroes are preserved throughout.

Verification accepts custom targets and recomputes them. Like Contract #2, reward is returned and displayed as contract feedback; this endpoint does not credit the SQLite account balance.

## Validation

From `my-app/backend` (Node.js is also needed for JavaScript parity tests):

```powershell
.\venv\Scripts\python.exe -m unittest discover -s tests -v
```

The tests compare full Python and JavaScript traces for every one of the 1,024 keys with three blocks each. An independent integer encryption implementation checks decryption for all keys and all 256 plaintext blocks across representative keys. Flask tests run without modifying the game's SQLite database.

From `my-app/frontend`:

```powershell
npm run build
```
