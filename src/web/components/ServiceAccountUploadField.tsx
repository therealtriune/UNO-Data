import React, { useMemo, useRef, useState } from 'react';
import { Check, Copy, Upload } from 'lucide-react';

interface Props {
  value: string;
  onChange: (nextValue: string, parsedMeta?: { clientEmail?: string; projectId?: string }) => void;
  placeholder?: string;
  required?: boolean;
  shareHint?: string;
}

export const ServiceAccountUploadField: React.FC<Props> = ({
  value,
  onChange,
  placeholder,
  required,
  shareHint = 'Add this email as Viewer in GA4 → Admin → Property Access Management.',
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [parseErr, setParseErr] = useState<string | null>(null);

  const parsedEmail = useMemo(() => {
    if (!value.trim()) return null;
    try {
      const obj = JSON.parse(value) as Record<string, unknown>;
      return typeof obj.client_email === 'string' ? obj.client_email : null;
    } catch {
      return null;
    }
  }, [value]);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseErr(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string') {
        setParseErr('That JSON file does not look like a Google Service Account key (missing client_email or private_key).');
        return;
      }
      setFileName(file.name);
      onChange(text, {
        clientEmail: parsed.client_email,
        projectId: typeof parsed.project_id === 'string' ? parsed.project_id : undefined,
      });
    } catch {
      setParseErr('Could not parse that file as valid JSON.');
    }
  };

  const handleCopyEmail = async () => {
    if (!parsedEmail) return;
    await navigator.clipboard.writeText(parsedEmail);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="flex-row" style={{ flexWrap: 'wrap' }}>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={(e) => void handleFilePick(e)}
        />
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => fileRef.current?.click()}
        >
          <Upload size={13} />
          {fileName ? `Loaded: ${fileName}` : 'Upload .json Key File'}
        </button>
        <span className="field-help">or paste JSON below</span>
      </div>

      {parseErr && (
        <div className="badge badge-err" style={{ borderRadius: 8, padding: '8px 10px', whiteSpace: 'normal' }}>
          {parseErr}
        </div>
      )}

      {parsedEmail && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 8,
            background: 'var(--accent-primary-soft)',
            border: '1px solid hsl(162, 36%, 78%)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div className="flex-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--accent-primary)' }}>
                Service Account Email Detected
              </div>
              <div className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                {parsedEmail}
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleCopyEmail()}>
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {copied ? 'Copied!' : 'Copy Email'}
            </button>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>{shareHint}</div>
        </div>
      )}

      <textarea
        className="textarea"
        style={{ minHeight: parsedEmail ? 56 : 84 }}
        placeholder={placeholder || '{"type":"service_account",...}'}
        required={required}
        value={value}
        onChange={(e) => {
          setFileName(null);
          setParseErr(null);
          onChange(e.target.value);
        }}
      />
    </div>
  );
};
