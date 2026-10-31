import { useEffect, useRef, useState } from 'react';
import { createLoginRequest } from '../loginRequest';

export function useLoginRequest(socket, kind, onSuccess) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const requestRef = useRef(null);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  useEffect(() => {
    const request = createLoginRequest({
      socket,
      kind,
      onPending: setIsSubmitting,
      onError: setError,
      onSuccess: (data) => onSuccessRef.current?.(data),
    });
    requestRef.current = request;
    return () => {
      request.dispose();
      requestRef.current = null;
    };
  }, [socket, kind]);

  return {
    isSubmitting,
    error,
    setError,
    submit: (payload) => requestRef.current?.submit(payload),
  };
}
