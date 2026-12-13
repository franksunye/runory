import { useMemo } from 'react';
import { planningFetch } from './planning-data';
import { dashboardFetch } from './dashboard-data';
import { recordFetch } from './record-hooks';

function unavailable(): never { throw new Error('Unavailable in the read-only sample'); }
export async function apiFetch(url:string, init?:RequestInit) {
  if (init?.method && init.method.toUpperCase() !== 'GET') return unavailable();
  return (await planningFetch(url, init)) ?? (await dashboardFetch(url, init)) ?? recordFetch(url) ?? unavailable();
}
export const apiDelete = unavailable, apiPatch = unavailable, apiPut = unavailable;
export function apiPost(url:string, body:unknown) {
  // The widget service uses POST for batch aggregation. Everything stays local.
  if (url !== '/api/workspaces/acme/widgets/batch') return unavailable();
  return dashboardFetch(url, {method:'POST', body:JSON.stringify(body)});
}
export default function useSWR(path:string|null) {
  return useMemo(() => ({
    data: path && typeof path === 'string' ? recordFetch(path)?.data : undefined,
    isLoading:false, error:undefined, mutate:async()=>undefined,
  }),[path]);
}
export const mutate = async()=>undefined;
export function useSWRConfig() { return {mutate}; }
export function SWRConfig({children}: {children:React.ReactNode}) { return children; }
