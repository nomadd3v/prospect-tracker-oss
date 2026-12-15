// Registers the Android hardware back-button handler (stack-style, last registered wins).
import { App } from '@capacitor/app';
import { useEffect, useRef } from 'react';
import { isNative } from '../lib/platform';

// Returns true if it consumed the event, false to let the next handler try.
type BackHandler = () => boolean;

const _stack: BackHandler[] = [];
let _registered = false;

function ensureListener() {
  if (_registered || !isNative) return;
  _registered = true;
  App.addListener('backButton', () => {
    for (let i = _stack.length - 1; i >= 0; i--) {
      if (_stack[i]()) return;
    }
    App.exitApp();
  });
}

/**
 * Register a back-button handler. Handlers are stacked — the most recently
 * mounted one gets first crack. Return true to consume the event, false to
 * pass it down. When the component unmounts the handler is removed automatically.
 */
export function useBackHandler(handler: BackHandler) {
  const ref = useRef(handler);

  useEffect(() => {
    ref.current = handler;
  }); // no deps — keeps ref.current fresh after every render

  useEffect(() => {
    ensureListener();
    const h: BackHandler = () => ref.current();
    _stack.push(h);
    return () => {
      const idx = _stack.lastIndexOf(h);
      if (idx !== -1) _stack.splice(idx, 1);
    };
  }, []);
}
