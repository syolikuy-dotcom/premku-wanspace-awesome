import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { api } from '@/shared/api-client';
import { UserIcon } from './Avatar';

const SHOW_MS = 4200;
const EVERY_MS = 16000;
const FIRST_MS = 4000;

interface Recent {
  who: string;
  product: string;
  at: string;
}

const ago = (iso: string): string => {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))} menit lalu`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`;
  return `${Math.floor(s / 86400)} hari lalu`;
};

function Fit({ max, min, className, dep, children }: { max: number; min: number; className?: string; dep: unknown; children?: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => {
      let size = max;
      el.style.fontSize = `${size}px`;
      while (el.scrollWidth > el.clientWidth + 0.5 && size > min) {
        size -= 0.5;
        el.style.fontSize = `${size}px`;
      }
    };
    fit();
    let dead = false;
    if (document.fonts && document.fonts.status !== 'loaded') {
      document.fonts.ready.then(() => {
        if (!dead) fit();
      }).catch(() => {});
    }
    return () => {
      dead = true;
    };
  }, [max, min, dep]);
  return <span ref={ref} className={`block overflow-hidden text-ellipsis whitespace-nowrap ${className || ''}`}>{children}</span>;
}

export default function Toast() {
  const reduce = useReducedMotion();
  const [item, setItem] = useState<(Recent & { k: number }) | null>(null);
  const idx = useRef(0);
  const { data } = useQuery({
    queryKey: ['recent'],
    queryFn: ({ signal }) => api<{ items: Recent[] }>('/api/recent', { method: 'GET', signal }),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const itemsRef = useRef<Recent[]>([]);
  itemsRef.current = (data && data.items) || [];
  const ready = itemsRef.current.length > 0;

  useEffect(() => {
    if (!ready) return undefined;
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = (fn: () => void, ms: number) => {
      timer = setTimeout(fn, ms);
    };
    const cycle = () => {
      if (dead) return;
      const list = itemsRef.current;
      if (document.hidden || !list.length) {
        later(cycle, 2000);
        return;
      }
      setItem({ ...list[idx.current++ % list.length], k: idx.current });
      later(() => {
        setItem(null);
        later(cycle, EVERY_MS - SHOW_MS);
      }, SHOW_MS);
    };
    later(cycle, FIRST_MS);
    return () => {
      dead = true;
      if (timer) clearTimeout(timer);
      setItem(null);
    };
  }, [ready]);

  const enter = reduce ? { opacity: 0 } : { opacity: 0, y: 12 };
  const shown = reduce ? { opacity: 1 } : { opacity: 1, y: 0 };
  const leave = reduce ? { opacity: 0 } : { opacity: 0, y: 8 };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[74px] z-[35] flex justify-start px-3 sm:bottom-0 sm:px-6 sm:pb-[calc(20px+env(safe-area-inset-bottom,0px))]"
      aria-live="polite"
    >
      <AnimatePresence mode="wait" initial={false}>
        {item && (
          <motion.div
            key={item.k}
            role="status"
            layout={false}
            initial={enter}
            animate={shown}
            exit={leave}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="will-change-transform [backface-visibility:hidden] flex w-auto min-w-[236px] max-w-[min(340px,calc(100vw-24px))] items-center gap-3 rounded-2xl border border-[#E4E8F0] bg-white/95 py-2 pl-2 pr-4 shadow-[0_12px_30px_-14px_rgba(17,19,24,0.22)] backdrop-blur-md"
          >
            <span aria-hidden="true" className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-[#14161B] text-white">
              <UserIcon size={16} />
            </span>
            <span className="min-w-0 flex-1">
              <Fit max={11} min={9.5} dep={item.k} className="text-[11px] font-medium leading-[1.25] text-[#647084]">
                {item.who} · {ago(item.at)}
              </Fit>
              <Fit max={13} min={11} dep={item.k} className="text-[13px] font-medium leading-[1.35] text-[#3E4554]">
                Membeli <b className="font-semibold text-[#111318]">{item.product}</b>
              </Fit>
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
