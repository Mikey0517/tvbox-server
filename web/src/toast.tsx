import { useEffect, useState } from 'react';

/** 极简提示条：收藏成功、线路不可播之类的短提示。 */
let push: ((message: string) => void) | null = null;

export function showToast(message: string): void {
  if (push) push(message);
}

export function ToastHost(): JSX.Element | null {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    push = setMessage;
    return () => {
      push = null;
    };
  }, []);

  useEffect(() => {
    if (message === null) return;
    const timer = window.setTimeout(() => setMessage(null), 2200);
    return () => window.clearTimeout(timer);
  }, [message]);

  if (message === null) return null;
  return (
    <div className="toast" role="status">
      {message}
    </div>
  );
}
