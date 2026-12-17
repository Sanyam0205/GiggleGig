import { useEffect, useState } from 'react';
import { api } from '../api';
import { useToast } from '../App';

/** Runs the same search as the Search button every day at the chosen times, through launchd or Task Scheduler. */
export function SearchSchedule() {
  const toast = useToast();
  const [state, setState] = useState<{ supported: boolean; times: string[] } | null>(null);
  const [time, setTime] = useState('09:00');
  useEffect(() => { api.schedule().then(setState, (e) => toast(e.message, true)); }, []);
  if (!state) return null;
  if (!state.supported) return <p className="muted">Daily scheduled searches are available on macOS and Windows.</p>;

  async function save(times: string[]) {
    try {
      const next = await api.setSchedule(times);
      setState(next);
      toast(next.times.length ? `Search scheduled every day at ${next.times.join(', ')}.` : 'Daily search switched off.');
    } catch (e: any) { toast(e.message, true); }
  }

  return (
    <div>
      <p className="muted">
        {state.times.length
          ? 'Searches every enabled source and quick-reviews new roles at these times each day, even with the desk closed. The computer must be on; a Mac that was asleep runs it on wake.'
          : 'No daily search is scheduled. Pick a time to search every enabled source and quick-review new roles automatically.'}
      </p>
      <div className="mode">
        <span className="label muted">Search daily at</span>
        {state.times.map((t) => (
          <button key={t} onClick={() => save(state.times.filter((x) => x !== t))} aria-label={`Remove ${t}`}>{t} ×</button>
        ))}
        <input className="field" type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time of day" />
        <button disabled={!time || state.times.includes(time)} style={{ opacity: !time || state.times.includes(time) ? 0.4 : 1 }} onClick={() => save([...state.times, time])}>Schedule</button>
      </div>
    </div>
  );
}
