import React, { useEffect, useRef, useState } from 'react';
import api from '../utils/api';
import { decryptMessage, deriveMessageKey } from '../utils/dh';
import './Lab4DH.css';

const PHASES = ['Key exchange', 'Intercept', 'Reconstruct', 'Delivery'];
// The server owns transitions. These entries describe the currently visible exhibit.
const SCENE = {
  alice_wire: [0, 'Public key in transit', 'Pause Alice’s public-key packet before it reaches the relay.', 'left', '→'],
  alice_held: [0, 'Identify the replacement', 'Compare Alice’s sent value with Bob’s arrival log.', 'left', '→'],
  alice_marked: [0, 'Trace the first substitution', 'Follow the replacement to Bob in the recording.', 'right', '→'],
  bob_wire: [0, 'Return key in transit', 'Pause Bob’s reply on its way back to Alice.', 'right', '←'],
  bob_held: [0, 'Identify the return key', 'Compare Bob’s sent value with Alice’s arrival log.', 'right', '←'],
  bob_marked: [0, 'Trace the second substitution', 'Follow the replacement back to Alice.', 'left', '←'],
  split: [0, 'MITM established', 'Both endpoints accepted a relay key. Open the payment trace.', 'both', '↔'],
  message_wire: [1, 'Encrypted payment in transit', 'Capture the sealed packet on Alice’s side of the relay.', 'left', '→'],
  message_held: [1, 'Captured packet', 'Select the session that can authenticate Alice’s ciphertext.', 'left', '→'],
  message_open: [2, 'Reconstruct the edit', 'Replace ACC-4821 with ACC-9007 and preserve the payment amount.', 'center', ''],
  message_edited: [3, 'Match the outgoing seal', 'Select the session that verifies the recorded re-encryption.', 'right', '→'],
  message_matched: [3, 'Replay delivery', 'Choose a capture for Bob to authenticate and open.', 'right', '→'],
  complete: [4, 'CONTRACT COMPLETED', 'Bob accepted the redirected payment inside his session with Mallory.', 'right', '→'],
  signed: [4, 'Authenticate the handshake', 'Test Alice’s original key or the recorded replacement against her tag.', 'right', '→'],
  blocked: [4, 'DEFENSE COMPLETED', 'Handshake blocked. Bob detected the substituted public key before the session opened.', 'right', '×'],
};

function Station({ name, role, relay }) {
  return <div className={'pr-station' + (relay ? ' pr-relay' : '')}>
    <div className="pr-device" aria-hidden="true">{relay ? <div className="pr-rack"><i /><i /><i /></div> : <div className="pr-monitor">›_</div>}</div>
    <strong>{name}</strong><small>{role}</small>
  </div>;
}

function Network({ state, busy, onCapture }) {
  const { stage } = state;
  const [phase, title, , route, arrow] = SCENE[stage];
  const key = phase === 0 || ['signed', 'blocked'].includes(stage);
  const packet = key ? 'KEY' : phase < 3 ? 'ENC' : 'EDIT';
  const mov = stage.endsWith('_wire') || stage.endsWith('_marked') || stage === 'complete';
  function lane(side) {
    const active = route === side || route === 'both';
    const cls = `pr-lane ${active ? 'pr-live' : ''} ${arrow === '←' ? 'pr-reverse' : ''}`;
    return <div className={cls}>
      <span className="pr-path" />
      {active && <span className="pr-dir" aria-hidden="true">{arrow}</span>}
      {active && route !== 'both' && <span className={`pr-chip-track ${mov ? 'pr-motion' : ''} ${stage === 'complete' ? 'pr-arrived' : ''}`}>
        {stage.endsWith('_wire') ?
          <button className="pr-chip" disabled={busy} onClick={onCapture} aria-label="Capture packet on the trace">{packet}</button> :
          <span className="pr-chip">{stage === 'blocked' ? 'DROP' : packet}</span>}
      </span>}
      {state.sessions && !['signed', 'blocked'].includes(stage) && <small>{side === 'left' ? 'K₁' : 'K₂'}</small>}
    </div>;
  }
  return <section aria-label={'Recorded route. ' + title} className={`pr-scope pr-color-${key ? 'key' : phase < 3 ? 'enc' : 'edit'} ${stage === 'blocked' ? 'pr-stop' : ''}`}>
    <div className="pr-bar"><span>Network trace</span><span className="pr-signal">● &nbsp;Incident replay</span></div>
    <div className="pr-map" key={stage}>
      <Station name="Alice" role="Sender" />{lane('left')}
      <Station name="Mallory" role="Recorded relay" relay />{lane('right')}
      <Station name="Bob" role="Recipient" />
    </div>
    <div className="pr-map-foot"><span>{key ? '◇ Public key' : phase < 3 ? '▣ Encrypted packet' : '▧ Modified packet'}</span>
      <span>{stage === 'blocked' ? 'Authentication failed' : stage === 'signed' ? 'Authenticated exchange' : state.sessions ? 'Two sessions identified' : 'Unauthenticated exchange'}</span>
    </div>
  </section>;
}

function Choice({ legend, options, value, set }) {
  return <fieldset className="pr-choices"><legend>{legend}</legend>{options.map(([id, label]) =>
    <label key={id} className={value === id ? 'pr-selected' : ''}>
      <input type="radio" name="evidence-choice" checked={value === id} onChange={() => set(id)} />{label}
    </label>)}</fieldset>;
}

function Inspector({ state }) {
  return <details className="pr-inspector"><summary>Crypto inspector</summary>
    <dl><dt>Classroom DH group</dt><dd>p = 23 · g = 5</dd>
      <dt>Sent public keys</dt><dd>Alice 8 · Bob 19</dd>
      {state.sessions && <><dt>Received public keys</dt><dd>Alice 17 · Bob 11</dd>
        <dt>Disclosed secrets</dt><dd>K₁ = {state.sessions.K1} · K₂ = {state.sessions.K2}</dd>
        <dt>Message keys</dt><dd>SHA-256 of the domain-separated DH secret → AES-256-GCM</dd></>}
      {state.packet && <><dt>96-bit IV</dt><dd>{state.packet.iv}</dd>
        <dt>Ciphertext</dt><dd>{state.packet.ciphertext.slice(0, -32)}</dd>
        <dt>128-bit tag</dt><dd>{state.packet.ciphertext.slice(-32)}</dd></>}
    </dl></details>;
}

export function Workbench({ state, busy, act, onBack }) {
  const { stage, packet } = state;
  const [choice, setChoice] = useState('');
  const [draft, setDraft] = useState(state.source || '');
  const [phase, heading, objective] = SCENE[stage];
  const titleRef = useRef(null);
  useEffect(() => { if (state.revision) titleRef.current?.focus({ preventScroll: true }); }, []);
  const action = (label, name, payload = {}, disabled = false) =>
    <button type="button" className="btn-cyber btn-cyber-cyan pr-action" disabled={busy || disabled}
      onClick={() => act(name, payload)}>{label} <span aria-hidden="true">→</span></button>;
  const choices = (legend, options) =>
    <Choice legend={legend} options={options} value={choice} set={setChoice} />;
  const sessionChoice = () => choices('Session key', [['K1', 'K₁ · Alice ↔ Mallory'], ['K2', 'K₂ · Mallory ↔ Bob']]);
  const proof = (name) => action(name === 'decrypt' ? 'Decrypt packet' : 'Verify outbound seal', name, { key: choice }, !choice);
  const isAlice = stage.startsWith('alice');
  let controls;
  if (stage.endsWith('_wire')) {
    controls = action('Capture packet', 'capture');
  } else if (stage.endsWith('_held') && phase === 0) {
    const [sender, receiver, sent, seen] = isAlice ? ['Alice', 'Bob', 8, 11] : ['Bob', 'Alice', 19, 17];
    controls = <><div className="pr-log"><span>{sender} sent <b>{sent}</b></span><span>{receiver} logged <b>{seen}</b></span></div>
      {choices('Which public key arrived?', [[sent, 'Original · ' + sent], [isAlice ? 17 : 11, 'Relay · ' + (isAlice ? 17 : 11)], [seen, 'Relay · ' + seen]])}
      {action('Mark replacement', 'identify', { public: choice }, !choice)}</>;
  } else if (stage.endsWith('_marked')) {
    controls = action(isAlice ? 'Follow key to Bob' : 'Follow key to Alice', 'trace');
  } else if (stage === 'split') {
    controls = action('Open payment trace', 'play');
  } else if (stage === 'message_held' || stage === 'message_edited') {
    controls = <><div className="pr-packet"><small>Sealed capture · AES-GCM</small><code>{packet.ciphertext.slice(0, 48)}…</code></div>
      {sessionChoice()}{proof(stage === 'message_held' ? 'decrypt' : 'match')}</>;
  } else if (stage === 'message_open') {
    controls = <><label className="pr-editor">Payment reconstruction
      <textarea value={draft} maxLength={256} rows={3} spellCheck={false} onChange={e => setDraft(e.target.value)} /></label>
      {action('Check reconstruction', 'reconstruct', { text: draft })}</>;
  } else if (stage === 'message_matched') {
    const damaged = { ...packet, ciphertext: (packet.ciphertext.startsWith('00') ? '01' : '00') + packet.ciphertext.slice(2) };
    controls = <>{choices('Delivery sample', [['intact', 'Intact capture'], ['damaged', 'Damaged copy']])}
      {action('Replay delivery to Bob', 'deliver', { packet: choice === 'intact' ? packet : damaged }, !choice)}</>;
  } else if (stage === 'complete') {
    controls = <><blockquote><small>Bob’s authenticated receipt</small>{state.received}</blockquote>
      <div className="pr-receipt"><strong>${state.completion.reward.toLocaleString('en-US')} {state.payout ? 'credited' : 'previously credited'}</strong></div>
      <button type="button" className="btn-cyber btn-cyber-cyan pr-action" onClick={onBack}>RETURN TO MARKETPLACE</button>
      {action('Optional defense · Try authenticated keys', 'defend')}</>;
  } else if (stage === 'signed') {
    controls = <>{choices('Key to verify with the pairwise HMAC', [[8, 'Alice’s original'], [11, 'Recorded replacement']])}
      {action('Verify at Bob', 'verify', { public: choice }, !choice)}
      {action('Leave optional defense', 'finish')}</>;
  } else {
    controls = <><p className="pr-lesson">Alice’s authentication tag binds her public key to this exchange. The replacement failed verification.</p>
      {action('FINISH CONTRACT', 'finish')}{action('REPLAY', 'defend')}</>;
  }
  return <section className={'pr-bench' + (stage === 'complete' || stage === 'blocked' ? ' pr-resolved' : '')}>
    <div className="pr-objective"><small>{stage === 'complete' ? 'Delivery receipt' : stage === 'signed' || stage === 'blocked' ? 'Contract completed · Optional defense' : 'Phase 0' + (phase + 1)}</small>
      <h2 ref={titleRef} tabIndex={-1}>{heading}</h2><p>{objective}</p></div>
    <fieldset className="pr-console" disabled={busy} aria-label="Packet controls">{controls}</fieldset>
  </section>;
}

export default function Lab4DH({ onBack, onBalanceUpdate }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [attempt, setAttempt] = useState(0);
  const active = useRef(null);
  const locked = useRef(false);
  const updateBalance = useRef(onBalanceUpdate);
  updateBalance.current = onBalanceUpdate;

  function apply(next) {
    setState(next);
    if (Number.isFinite(next.balance)) updateBalance.current?.(next.balance);
  }

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setFeedback('');
    api.post('/api/lab4/session', {}, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) apply(data); })
      .catch(err => { if (!controller.signal.aborted) setFeedback(err.response?.data?.error || 'Could not load your checkpoint.'); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [attempt]);

  async function act(action, payload = {}) {
    if (locked.current || busy || !state) return;
    locked.current = true;
    setBusy(true);
    setFeedback('');
    const { signal } = active.current;
    try {
      if (action === 'decrypt' || action === 'match') {
        const key = await deriveMessageKey(state.sessions[payload.key]);
        payload = { ...payload, proof: await decryptMessage(state.packet, key) };
      }
      const { data } = await api.post('/api/lab4/action', {
        run: state.run, revision: state.revision, action, ...payload,
      }, { signal });
      if (!signal.aborted) apply(data);
    } catch (err) {
      if (!signal.aborted) {
        const message = err.response?.data?.error || err.message || 'Connection lost. Retry this checkpoint.';
        setFeedback(message);
        if (err.response?.status === 409) {
          try {
            const { data } = await api.post('/api/lab4/session', {}, { signal });
            if (!signal.aborted) apply(data);
          } catch {
            if (!signal.aborted) {
              setState(null);
              setFeedback('Could not reload the saved checkpoint. Reconnect to resume.');
            }
          }
        } else if (err.isAxiosError && (!err.response || err.response.status >= 500)) {
          setState(null);
          setFeedback(err.response?.data?.error || 'The server could not confirm this action. Reload your saved checkpoint.');
        }
      }
    } finally {
      locked.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  const phase = state ? SCENE[state.stage][0] : 0;
  return <main className="phantom" lang="en">
    <nav aria-label="Contract navigation"><button onClick={onBack}>← Marketplace</button>
      {state && <button disabled={busy} onClick={() => act('reset')}>↻ Restart replay</button>}</nav>
    <header className="pr-title"><div><small>Contract #4 &nbsp;/&nbsp; MITM investigation</small>
      <h1>Operation <em>Phantom Relay</em></h1><p>Trace how Mallory redirected Alice’s payment to Bob.</p></div><div className="pr-bounty"><small>Contract reward</small><strong>$1,000</strong></div></header>
    <ol className="pr-phases" aria-label="Mission phases">{PHASES.map((name, i) =>
      <li key={name} className={i === phase ? 'current' : i < phase ? 'done' : ''} aria-current={i === phase ? 'step' : undefined}>
        <span>{i < phase ? '✓' : '0' + (i + 1)}</span>{name}</li>)}</ol>
    {state ? <>
      <Network state={state} busy={busy} onCapture={() => act('capture')} />
      <Workbench key={state.run + state.stage} state={state} busy={busy} act={act} onBack={onBack} />
    </> : <p className="pr-loading" role="status">{busy ? 'Opening incident trace…' : 'Trace unavailable.'}</p>}
    {feedback && <div role="alert" className="pr-feedback">{feedback}
      {!state && <button className="btn-cyber" onClick={() => setAttempt(n => n + 1)}>Reload checkpoint</button>}</div>}
    {!feedback && state?.notice && <p role="status" className="pr-notice">{state.notice}</p>}
    {state && <Inspector key={state.run} state={state} />}
  </main>;
}
