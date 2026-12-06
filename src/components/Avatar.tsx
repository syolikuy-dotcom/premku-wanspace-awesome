import { User } from 'lucide-react';

export default function Avatar() {
  return <User className="block-svg" size={22} strokeWidth={2} aria-hidden="true" focusable="false" />;
}

export function UserIcon({ size = 20 }: { size?: number }) {
  return <User className="block-svg" size={size} strokeWidth={2} aria-hidden="true" focusable="false" />;
}
