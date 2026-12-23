import { useMemo } from 'react';
import { useGateway } from '@/context/gateway-provider';
import { deviceScope } from './device-scope';

export function useDeviceScope() {
  const { activeGateway } = useGateway();
  const id = activeGateway?.id;
  const token = activeGateway?.token;
  return useMemo(() => id ? deviceScope({ id, token }) : undefined, [id, token]);
}
