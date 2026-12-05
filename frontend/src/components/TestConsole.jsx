import React, { useRef, useState } from 'react';
import { getAuthHeaders } from '../lib/utils.js';

const inputClass = 'w-full rounded-xl border border-white/10 bg-[#172255] px-3 py-2.5 text-sm text-white outline-none focus:border-[#3D72E8]';
const channels = { signal: 'Signal', whatsapp: 'WhatsApp' };
const sampleSender = '+12025550123';

export default function TestConsole() {
  const [channel, setChannel] = useState('signal');
  const [from, setFrom] = useState(sampleSender);
  const [text, setText] = useState('');
  const [deliver, setDeliver] = useState(false);
  const [pending, setPending] = useState(false);
  const [transcript, setTranscript] = useState([]);
  const nextId = useRef(0);

  async function runTest(event) {
    event.preventDefault();
    if (pending || !text.trim()) return;
    const input = { channel, from: from.trim(), text, deliver };
    const id = nextId.current++;
    setTranscript(entries => [...entries, { ...input, id }]);
    setPending(true);
    let result;
    try {
      const apiBase = import.meta.env.VITE_API_URL || '';
      const response = await fetch(`${apiBase}/api/test/message`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Test message failed');
    } catch (error) {
      result = { error: error.message };
    } finally {
      setTranscript(entries => entries.map(entry => entry.id === id ? { ...entry, result } : entry));
      setPending(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto px-5 py-5">
      <div className="mx-auto max-w-3xl space-y-4">
        <form onSubmit={runTest} className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <p className="text-sm text-white/60">
            Simulate an incoming message to see how StuntCock responds. By default, nothing is sent to Signal or WhatsApp.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm font-medium text-white/80">
              <span>Channel</span>
              <select className={inputClass} value={channel} onChange={event => setChannel(event.target.value)}>
                {Object.entries(channels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="space-y-1.5 text-sm font-medium text-white/80">
              <span>Sender phone number</span>
              <input className={inputClass} type="tel" value={from} required onChange={event => setFrom(event.target.value)} />
            </label>
          </div>
          <label className="block space-y-1.5 text-sm font-medium text-white/80">
            <span>Test message</span>
            <textarea className={inputClass} rows={3} value={text} required onChange={event => setText(event.target.value)} />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm text-white/70">
              <input type="checkbox" checked={deliver} onChange={event => setDeliver(event.target.checked)} />
              Deliver the reply to the sender on {channels[channel]}
            </label>
            <button type="submit" disabled={pending || !text.trim()}
              className="rounded-xl bg-[#3D72E8] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
              {pending ? 'Testing…' : 'Run test'}
            </button>
          </div>
          {deliver && from.trim() === sampleSender && (
            <p className="text-sm text-amber-200">The sample number is for dry runs. Use a number registered on {channels[channel]} to deliver the reply.</p>
          )}
        </form>

        <section aria-label="Test transcript" aria-live="polite" className="space-y-4">
          {!transcript.length && <p className="py-6 text-center text-sm text-white/40">Your test messages and replies will appear here.</p>}
          {transcript.map(({ id, channel, from, text, result }) => (
            <div key={id} className="flex flex-col gap-2">
              <div className="max-w-[85%] self-end rounded-2xl rounded-tr-sm border border-[#3D72E8]/30 bg-[#3D72E8]/15 px-4 py-3">
                <p className="mb-1 text-xs text-white/60">{channels[channel]} · {from}</p>
                <p className="whitespace-pre-wrap break-words text-sm text-white">{text}</p>
              </div>
              <div className="max-w-[85%] self-start rounded-2xl rounded-tl-sm border border-white/10 bg-white/5 px-4 py-3">
                <p className="mb-1 text-xs text-white/60">
                  StuntCock{result?.ruleName ? ` · ${result.ruleName}` : ''}
                  {result?.reply ? (result.delivered ? ' · Sent' : ' · Not sent') : ''}
                </p>
                {result?.reply && <p className="whitespace-pre-wrap break-words text-sm text-white">{result.reply}</p>}
                {result?.error && <p className="break-words text-sm text-red-300">{result.error}</p>}
                {!result?.reply && !result?.error && (
                  <p className="text-sm text-white/50">
                    {!result ? 'Waiting for a reply…' : result.ruleName ? 'No reply generated.' : 'No rule matched; StuntCock didn’t reply.'}
                  </p>
                )}
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
