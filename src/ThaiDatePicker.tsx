import { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { bangkokToday, formatThaiDate, parseThaiDate } from './thaiDate';
import './thai-datepicker.css';

const months = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const weekdays = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
type Props = { label: string; value: string; onChange: (value: string) => void; onCommit?: (value: string) => void; min?: string; disabled?: boolean };

export default function ThaiDatePicker({ label, value, onChange, onCommit, min, disabled }: Props) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const textEdited = useRef(false);
  const [text, setText] = useState(() => formatThaiDate(value));
  const [selected, setSelected] = useState(value);
  const [view, setView] = useState(() => value.slice(0, 7));
  const [year, month] = view.split('-').map(Number);
  const today = bangkokToday();
  const valid = (iso: string) => (!min || iso >= min) && iso >= '1900-01-01' && iso <= '2199-12-31';

  useEffect(() => { setText(formatThaiDate(value)); }, [value]);
  useEffect(() => {
    const parsed = parseThaiDate(text);
    input.current?.setCustomValidity(!parsed ? 'กรุณาระบุวันที่ วว/ดด/ปี พ.ศ. ให้ถูกต้อง' : min && parsed < min ? 'วันที่สิ้นสุดต้องไม่น้อยกว่าวันที่เริ่มต้น' : '');
  }, [text, min]);

  function open() {
    setSelected(value);
    setView(value.slice(0, 7));
    dialog.current?.showModal();
  }
  function apply(iso = selected) {
    if (!valid(iso)) return;
    textEdited.current = false;
    onChange(iso);
    setText(formatThaiDate(iso));
    input.current?.setCustomValidity('');
    dialog.current?.close();
    onCommit?.(iso);
  }
  function commitText() {
    const parsed = parseThaiDate(text);
    if (!parsed || !valid(parsed)) {
      input.current?.reportValidity();
      return;
    }
    setText(formatThaiDate(parsed));
    if (textEdited.current) {
      textEdited.current = false;
      onCommit?.(parsed);
    }
  }
  function changeMonth(offset: number) {
    const date = new Date(Date.UTC(year, month - 1 + offset, 1));
    setView(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return <div className="thai-date-field">
    <label htmlFor={id}>{label}</label>
    <div className="thai-date-input">
      <input ref={input} id={id} type="text" inputMode="numeric" placeholder="วว/ดด/ปี พ.ศ." aria-label={`${label} (วัน/เดือน/ปี พ.ศ.)`} value={text} required disabled={disabled}
        onChange={event => {
          const next = event.target.value;
          textEdited.current = true;
          setText(next);
          const parsed = parseThaiDate(next);
          if (parsed && valid(parsed)) onChange(parsed);
        }}
        onBlur={commitText}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commitText();
          }
        }}/>
      <button type="button" className="thai-calendar-toggle" onClick={open} disabled={disabled} aria-label={`เปิดปฏิทิน${label}`} aria-haspopup="dialog"><CalendarDays size={20}/></button>
    </div>
    <dialog ref={dialog} className="thai-datepicker-dialog" aria-labelledby={`${id}-title`} onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <h3 id={`${id}-title`}>{label} · พ.ศ.</h3>
      <div className="thai-calendar-heading">
        <button type="button" aria-label="เดือนก่อนหน้า" onClick={() => changeMonth(-1)} disabled={view === '1900-01'}><ChevronLeft size={20}/></button>
        <select aria-label="เดือน" value={month} onChange={event => setView(`${year}-${event.target.value.padStart(2, '0')}`)}>{months.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}</select>
        <select aria-label="ปี พ.ศ." value={year} onChange={event => setView(`${event.target.value}-${String(month).padStart(2, '0')}`)}>{Array.from({ length: 300 }, (_, i) => <option key={1900 + i} value={1900 + i}>{2443 + i}</option>)}</select>
        <button type="button" aria-label="เดือนถัดไป" onClick={() => changeMonth(1)} disabled={view === '2199-12'}><ChevronRight size={20}/></button>
      </div>
      <div className="thai-calendar-days">
        {weekdays.map(day => <span className="thai-weekday" key={day}>{day}</span>)}
        {Array.from({ length: firstWeekday }, (_, i) => <span key={`blank-${i}`}/>)}
        {Array.from({ length: days }, (_, i) => {
          const iso = `${view}-${String(i + 1).padStart(2, '0')}`;
          return <button type="button" key={iso} className={`${iso === selected ? 'selected' : ''} ${iso === today ? 'today' : ''}`} disabled={!valid(iso)} aria-label={`${i + 1} ${months[month - 1]} ${year + 543}`} aria-pressed={iso === selected} aria-current={iso === today ? 'date' : undefined} onClick={() => setSelected(iso)} onDoubleClick={() => apply(iso)}>{i + 1}</button>;
        })}
      </div>
      <p className="thai-calendar-selection">{formatThaiDate(selected)} พ.ศ.</p>
      <div className="thai-calendar-actions"><button type="button" disabled={!valid(today)} onClick={() => apply(today)}>วันนี้</button><span/><button type="button" onClick={() => dialog.current?.close()}>ยกเลิก</button><button type="button" className="thai-calendar-apply" disabled={!valid(selected)} onClick={() => apply()}>ตกลง</button></div>
    </dialog>
  </div>;
}
