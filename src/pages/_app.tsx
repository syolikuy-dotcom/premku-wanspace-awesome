import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import '../styles/globals.css';
import { setCsrf } from '@/shared/api-client';
import { QueryProvider } from '@/shared/query';
import { installGuard } from '@/shared/protect';
import type { AppProps } from 'next/app';
import type { BaseProps } from '@/shared/types';

const Toast = dynamic(() => import('@/components/Toast'), { ssr: false });

export default function App({ Component, pageProps }: AppProps<Partial<BaseProps>>) {
  if (pageProps && pageProps.csrf) setCsrf(pageProps.csrf);
  const router = useRouter();
  const shell = pageProps && pageProps.shell;
  const [navigating, setNavigating] = useState(false);

  useEffect(() => {
    document.body.classList.toggle('app', shell === 'app' && !!pageProps.user);
  }, [shell, pageProps]);

  const guard = !(pageProps && pageProps.admin);
  useEffect(() => (guard ? installGuard() : undefined), [guard]);

  useEffect(() => {
    const start = () => setNavigating(true);
    const done = () => setNavigating(false);
    router.events.on('routeChangeStart', start);
    router.events.on('routeChangeComplete', done);
    router.events.on('routeChangeError', done);
    return () => {
      router.events.off('routeChangeStart', start);
      router.events.off('routeChangeComplete', done);
      router.events.off('routeChangeError', done);
    };
  }, [router]);

  return (
    <MotionConfig reducedMotion="user">
      <QueryProvider>
        <AnimatePresence>
          {navigating && (
            <motion.div
              key="nav-progress"
              className="nav-progress"
              initial={{ scaleX: 0.08, opacity: 1 }}
              animate={{ scaleX: 0.85, opacity: 1 }}
              exit={{ scaleX: 1, opacity: 0 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            />
          )}
        </AnimatePresence>
        <Component {...pageProps} />
        {shell !== 'app' || !pageProps.admin ? <Toast /> : null}
      </QueryProvider>
    </MotionConfig>
  );
}
