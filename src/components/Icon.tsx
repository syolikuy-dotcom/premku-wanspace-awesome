import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  Home,
  Layers,
  LayoutGrid,
  List,
  Lock,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  Upload,
  User,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

const LUCIDE: Record<string, LucideIcon> = {
  home: Home,
  grid: LayoutGrid,
  cart: ShoppingCart,
  user: User,
  users: Users,
  bag: ShoppingBag,
  wallet: Wallet,
  logout: LogOut,
  menu: Menu,
  x: X,
  search: Search,
  mail: Mail,
  check: Check,
  refresh: RefreshCw,
  copy: Copy,
  shield: ShieldCheck,
  receipt: Receipt,
  layers: Layers,
  chevron: ChevronDown,
  settings: Settings,
  box: Package,
  eye: Eye,
  eyeOff: EyeOff,
  alert: AlertTriangle,
  bolt: Zap,
  list: List,
  download: Download,
  pulse: Activity,
  clock: Clock,
  arrow: ArrowRight,
  upload: Upload,
  lock: Lock,
  trash: Trash2,
  plus: Plus,
  camera: Camera,
};

const BRAND_PATHS: Record<'whatsapp' | 'gmail' | 'instagram', JSX.Element> = {
  whatsapp: (
    <>
      <path d="M3 21l1.7-5A8.5 8.5 0 1 1 8 19.3z" />
      <path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.4-2-1-1 .7a4 4 0 0 1-1.8-1.8l.7-1-1-2z" />
    </>
  ),
  gmail: (
    <path d="M4 19h3v-8.5l5 3.8 5-3.8V19h3a1 1 0 0 0 1-1V7.2a1.2 1.2 0 0 0-1.9-1L12 11 4.9 6.2A1.2 1.2 0 0 0 3 7.2V18a1 1 0 0 0 1 1z" />
  ),
  instagram: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.2" cy="6.8" r=".6" fill="currentColor" />
    </>
  ),
};

export type IconName =
  | 'home'
  | 'grid'
  | 'cart'
  | 'user'
  | 'users'
  | 'bag'
  | 'wallet'
  | 'logout'
  | 'menu'
  | 'x'
  | 'search'
  | 'mail'
  | 'whatsapp'
  | 'check'
  | 'refresh'
  | 'copy'
  | 'shield'
  | 'receipt'
  | 'layers'
  | 'chevron'
  | 'settings'
  | 'box'
  | 'eye'
  | 'eyeOff'
  | 'alert'
  | 'bolt'
  | 'list'
  | 'download'
  | 'pulse'
  | 'clock'
  | 'arrow'
  | 'gmail'
  | 'instagram'
  | 'upload'
  | 'lock'
  | 'trash'
  | 'plus'
  | 'camera';

export default function Icon({ n, size = 20 }: { n: IconName; size?: number }) {
  if (n === 'whatsapp' || n === 'gmail' || n === 'instagram') {
    return (
      <svg
        className="ic"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {BRAND_PATHS[n]}
      </svg>
    );
  }
  const Comp = LUCIDE[n] || MessageCircle;
  return <Comp className="ic" size={size} strokeWidth={1.9} aria-hidden="true" focusable="false" />;
}
