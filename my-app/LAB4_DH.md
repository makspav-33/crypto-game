# Contract 4 · Operation Phantom Relay

Open Contract #4 in the marketplace after signing in. The player operates Mallory’s fictional relay in a classroom DH group with prime 23 and generator 5. The first verified delivery credits $1,000 to the player’s wallet.

## Play

1. Intercept Alice’s public key at Mallory. Choose an exponent, inspect the calculated replacement, and forward it to Bob. Continue to Bob’s reply, intercept it separately, and forward a replacement to Alice using a different exponent. Confirm the two deliveries to establish the sessions.
2. Open the payment trace, capture Alice’s encrypted packet, and select the matching disclosed key to decrypt it.
3. Edit the reconstructed payment to change ACC-4821 to ACC-9007 while preserving the rest of the message. Select the Mallory–Bob session and encrypt the modified message.
4. Forward the prepared packet to Bob. Editing again discards the prepared ciphertext and requires fresh encryption. Bob’s receipt completes the contract. The player can return to the marketplace here.
5. Optionally repeat the handshake with a pairwise HMAC. Bob can verify Alice’s original public key and detect the player’s substitution. Finish returns to the receipt and Replay repeats the defense.

Wrong answers keep the current checkpoint. Returning to the contract resumes the last accepted action. Restart creates a fresh replay and retains previously earned credit. The Crypto Inspector exposes the current exhibit’s classroom parameters, IV, ciphertext and tag.

## Implementation

Flask validates each replacement against the chosen exponent and derives K1 from Alice’s public key and her relay exponent, and K2 from Bob’s public key and his relay exponent. Each session label and DH secret feed the existing SHA-256 derivation for AES-256-GCM. Including the label distinguishes the encryption keys even if the small group produces equal numeric secrets.

The server encrypts the original payment under K1 and the validated reconstruction under K2, using a fresh 96-bit IV each time. The browser opens Alice’s packet with Web Crypto. Bob opens the forwarded packet under K2 in the local backend. Flask independently authenticates the packets and checks the recovered text, edited payment and delivered bytes. SQLite stores the accepted exponents and current sealed packet so reopening a checkpoint restores the same exchange.

The optional handshake uses a separate random 256-bit authentication key for each replay. HMAC-SHA-256 covers the replay identifier, sender, recipient, group and public value. The authentication key stays on the server.

Both API routes require the game’s bearer token. `POST /api/lab4/session` creates or resumes the current user’s case. `POST /api/lab4/action` accepts one action for that user’s current run identifier and revision. The server checks transitions and returns the next checkpoint. Out-of-order actions and invalid evidence leave the stored state intact. An outdated revision returns HTTP 409 so the browser can reload.

SQLite records each player’s checkpoint in `lab4_runs`. The verified delivery, completion record and wallet update share a write transaction. A Contract #4-specific unique index on `completed_contracts` limits the payout to one per player.

When upgrading an older save, an unfinished key exchange resumes the sequential exchange. Saves that already established both sessions retain the recorded exponents, gameplay checkpoint and any earned reward.

## Run and verify

Install `backend/requirements.txt` into the Python environment. Start the existing Flask app and Vite frontend. The browser requires localhost or HTTPS for Web Crypto.

From `backend`, run `python -B -m unittest discover -s tests -v`. From `frontend`, run `npm ci`, `npm run test:dh`, `npm run lint` and `npm run build`. Install the existing parent package dependencies in `my-app` as well for the shared Axios client.
