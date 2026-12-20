import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { AssetInput, PlanInput } from './maintenance-api';
import { priorities } from './work-orders-api';
import { priorityNames } from './work-order-labels';

type FormProps = {
  disabled: boolean;
  onCancel: () => void;
};

function formText(values: FormData, key: string) {
  return String(values.get(key) ?? '').trim();
}

export function AssetForm({ disabled, onCancel, onSave }: FormProps & { onSave: (input: AssetInput) => void }) {
  const first = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  useEffect(() => { first.current?.focus(); }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const values = new FormData(event.currentTarget);
    const input = { code: formText(values, 'code'), name: formText(values, 'name'), location: formText(values, 'location') };
    if (!input.code || !input.name || !input.location) {
      setError('Completá el código, el nombre y la ubicación.');
      return;
    }
    setError('');
    onSave(input);
  }

  return (
    <form aria-label="Registrar activo" onSubmit={submit}>
      <fieldset className="maintenance-form" disabled={disabled}>
        <legend>Registrar activo</legend>
        <div className="maintenance-fields">
          <label className="field">Código
            <input name="code" ref={first} required maxLength={64} />
          </label>
          <label className="field">Nombre del activo
            <input name="name" required maxLength={120} />
          </label>
          <label className="field">Ubicación
            <input name="location" required maxLength={120} />
          </label>
        </div>
        {error && <p role="alert" className="feedback feedback--error">{error}</p>}
        <div className="action-row">
          <button type="submit">Crear activo</button>
          <button type="button" className="button-secondary" onClick={onCancel}>Cancelar</button>
        </div>
      </fieldset>
    </form>
  );
}

export function PlanForm({ today, disabled, onCancel, onSave }: FormProps & {
  today: string;
  onSave: (input: PlanInput) => void;
}) {
  const first = useRef<HTMLInputElement>(null);
  const instructionHint = useId();
  const [error, setError] = useState('');
  useEffect(() => { first.current?.focus(); }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const values = new FormData(event.currentTarget);
    const title = formText(values, 'title');
    const instructions = formText(values, 'instructions');
    const intervalDays = Number(values.get('intervalDays'));
    const firstDueDate = formText(values, 'firstDueDate');
    const priority = priorities.find((value) => value === values.get('priority'));
    if (!title || !instructions || !priority || !firstDueDate
      || !Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 3650) {
      setError('Revisá el nombre, las instrucciones, la prioridad, el intervalo y el primer vencimiento.');
      return;
    }
    if (/\p{Cc}/u.test(instructions)) {
      setError('Escribí las instrucciones en un solo párrafo, sin saltos de línea.');
      return;
    }
    setError('');
    onSave({ title, instructions, priority, intervalDays, firstDueDate });
  }

  return (
    <form aria-label="Nuevo plan preventivo" onSubmit={submit}>
      <fieldset className="maintenance-form" disabled={disabled}>
        <legend>Nuevo plan preventivo</legend>
        <label className="field">Nombre del plan
          <input ref={first} name="title" required maxLength={160} />
        </label>
        <label className="field">Instrucciones
          <textarea name="instructions" rows={3} required maxLength={1000} aria-describedby={instructionHint} />
        </label>
        <p id={instructionHint} className="maintenance-meta">Hasta 1.000 caracteres en un solo párrafo.</p>
        <div className="maintenance-fields">
          <label className="field">Prioridad
            <select name="priority" defaultValue="MEDIA">
              {priorities.map((priority) => <option key={priority} value={priority}>{priorityNames[priority]}</option>)}
            </select>
          </label>
          <label className="field">Intervalo (días)
            <input name="intervalDays" type="number" min={1} max={3650} step={1} required />
          </label>
          <label className="field">Primer vencimiento
            <input name="firstDueDate" type="date" min="1900-01-01" max="9999-12-31" defaultValue={today} required />
          </label>
        </div>
        {error && <p role="alert" className="feedback feedback--error">{error}</p>}
        <div className="action-row">
          <button type="submit">Crear plan preventivo</button>
          <button type="button" className="button-secondary" onClick={onCancel}>Cancelar</button>
        </div>
      </fieldset>
    </form>
  );
}
