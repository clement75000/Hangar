import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

/** Dark on light in every theme, or cameras can't read it. */
export function QrCode({ value, label }: { value: string; label: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(value, { margin: 2, width: 336 }).then((data) => {
      if (!cancelled) setSrc(data);
    });
    return () => {
      cancelled = true;
    };
  }, [value]);
  return src ? <img src={src} alt={label} /> : null;
}
