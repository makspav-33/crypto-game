import React, { useState } from 'react';
import { decodeSegment, encodeSegment, parseObject, signJwt } from '../utils/lab2Jwt';
import './Lab2JWT.css';

async function targetRequest(path, body) {
  // Target errors belong to the lab, independently of the player's login session.
  const response = await fetch(`/api/lab2/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${data.error || 'Request failed'}`);
  return data;
}

export default function Lab2JWT({ onBack }) {
  const [original, setOriginal] = useState('');
  const [header, setHeader] = useState('');
  const [payload, setPayload] = useState('');
  const [secret, setSecret] = useState('');
  const [forged, setForged] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const run = async (operation, action) => {
    setBusy(operation);
    setError('');
    setResult(null);
    try { await action(); }
    catch (err) { setError(err.message || 'Unable to connect to the server.'); }
    finally { setBusy(''); }
  };

  const intercept = () => run('intercept', async () => {
    const data = await targetRequest('get-target-token');
    const parts = data.token.split('.');
    if (parts.length !== 3) throw new Error('The server returned an invalid JWT.');
    const decodedHeader = decodeSegment(parts[0]);
    const decodedPayload = decodeSegment(parts[1]);
    setOriginal(data.token);
    setHeader(JSON.stringify(decodedHeader, null, 2));
    setPayload(JSON.stringify(decodedPayload, null, 2));
    setForged('');
  });

  const exploit = () => run('sign', async () => {
    setForged('');
    setForged(await signJwt(parseObject(header, 'Header'), parseObject(payload, 'Payload'), secret));
  });

  const edit = (setter) => (event) => {
    setter(event.target.value);
    setForged('');
    setResult(null);
    setError('');
  };

  const submit = () => run('vault', async () => {
    const data = await targetRequest('admin-vault', { token: forged || original });
    setResult(data);
  });

  // Retain the original signature to demonstrate why editing JSON alone fails.
  const sendUnsignedEdit = () => run('tamper', async () => {
    const token = [
      encodeSegment(parseObject(header, 'Header')),
      encodeSegment(parseObject(payload, 'Payload')),
      original.split('.')[2],
    ].join('.');
    setResult(await targetRequest('admin-vault', { token }));
  });

  const activeToken = forged || original;
  const segments = activeToken ? activeToken.split('.') : [];

  return (
    <main className="lab2-jwt" lang="en" aria-busy={Boolean(busy)}>
      {onBack && <button type="button" className="btn-cyber" onClick={onBack}>← Marketplace</button>}
      <section className="lab2-panel">
        <p className="lab2-caption">CONTRACT #2 // TARGET: TRAINING VAULT // REWARD: $500</p>
        <h1>JWT Inspector &amp; Exploit Console</h1>
        <p>Intercept the training server's token, change the role to <code>admin</code>, and sign it with the secret key you discovered.</p>
        <details>
          <summary>Briefing / Secret Key Hint</summary>
          <p>The server uses a weak secret based on a first and last name: <code>FirstnameLastname</code>. Signature verification is enabled, so editing the payload alone is not enough.</p>
        </details>
        <button type="button" className="btn-cyber" disabled={Boolean(busy)} onClick={intercept}>
          {busy === 'intercept' ? 'Intercepting…' : 'Get Intercepted Token'}
        </button>
      </section>

      {original && <>
        <section className="lab2-panel">
          <h2>{forged ? 'Forged JWT' : 'Intercepted JWT'}</h2>
          <div className="lab2-segments" aria-label="JWT segments">
            {segments.map((segment, index) => (
              <div key={index} className={`lab2-segment lab2-part-${index}`}>
                <strong>{['HEADER', 'PAYLOAD', 'SIGNATURE'][index]}</strong>
                <code>{segment}</code>
              </div>
            ))}
          </div>
          <p>Decoding reveals the JWT contents; the server verifies authenticity.</p>
          <div className="lab2-editors">
            <label className="lab2-part-0" htmlFor="lab2-header">Header (JSON)
              <textarea id="lab2-header" value={header} onChange={edit(setHeader)} disabled={Boolean(busy)} spellCheck={false} />
            </label>
            <label className="lab2-part-1" htmlFor="lab2-payload">Payload (JSON)
              <textarea id="lab2-payload" value={payload} onChange={edit(setPayload)} disabled={Boolean(busy)} spellCheck={false} />
            </label>
          </div>
          <label htmlFor="lab2-secret">Secret Key
            <input id="lab2-secret" value={secret} onChange={edit(setSecret)} disabled={Boolean(busy)} placeholder="Enter the secret key you discovered" autoComplete="off" spellCheck={false} />
          </label>
          <div className="lab2-actions">
            <button type="button" className="btn-cyber" disabled={Boolean(busy)} onClick={exploit}>
              {busy === 'sign' ? 'Signing…' : 'Forge and Sign Token (Exploit)'}
            </button>
            <button type="button" className="btn-cyber btn-cyber-danger" disabled={Boolean(busy)} onClick={sendUnsignedEdit}>
              Test Changes Without Re-signing
            </button>
          </div>
        </section>

        <section className="lab2-panel">
          <label htmlFor="lab2-output">Vault Token — {forged ? 'Forged' : 'Original'}
            <textarea id="lab2-output" className="lab2-output" value={activeToken} readOnly spellCheck={false} />
          </label>
          <button type="button" className="btn-cyber btn-cyber-cyan" disabled={Boolean(busy)} onClick={submit}>
            {busy === 'vault' ? 'Verifying…' : 'Send to Vault (POST /api/lab2/admin-vault)'}
          </button>
        </section>
      </>}

      {error && <div className="lab2-panel lab2-error" role="alert">{error}</div>}
      {result?.success && <section className="lab2-panel lab2-success" role="status">
        <h2>{result.message}</h2>
        <p>Contract reward: <strong>${result.reward}</strong></p>
        <code>{result.flag}</code>
      </section>}
    </main>
  );
}
