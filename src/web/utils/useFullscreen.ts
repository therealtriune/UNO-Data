import { useCallback, useEffect, useState } from 'react';

interface FullscreenDoc extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenEl extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

/**
 * Provides full-screen viewing with native Fullscreen API when supported,
 * gracefully falling back to a viewport-filling CSS state and Escape-key exit.
 */
export function useFullscreen(targetRef?: React.RefObject<HTMLElement | null>) {
  const [isFullscreen, setIsFullscreen] = useState(false);

  const isNativeFullscreen = () => {
    const doc = document as FullscreenDoc;
    return Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
  };

  useEffect(() => {
    const onFsChange = () => {
      if (!isNativeFullscreen()) {
        setIsFullscreen(false);
      } else {
        setIsFullscreen(true);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen && !isNativeFullscreen()) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen]);

  const enter = useCallback(async () => {
    setIsFullscreen(true);
    try {
      const el = (targetRef?.current || document.documentElement) as FullscreenEl;
      if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen();
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        await el.webkitRequestFullscreen();
      }
    } catch {
      // Gracefully keep CSS full-screen state if browser blocks native fullscreen
    }
  }, [targetRef]);

  const exit = useCallback(async () => {
    setIsFullscreen(false);
    try {
      const doc = document as FullscreenDoc;
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        await document.exitFullscreen();
      } else if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
        await doc.webkitExitFullscreen();
      }
    } catch {
      // Already exited
    }
  }, []);

  const toggle = useCallback(() => {
    if (isFullscreen) {
      void exit();
    } else {
      void enter();
    }
  }, [enter, exit, isFullscreen]);

  return { isFullscreen, enter, exit, toggle };
}
