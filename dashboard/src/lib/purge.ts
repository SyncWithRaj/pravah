export interface PurgeResponse {
  edges?: { edgeId: string; confirmed: boolean }[];
}

export function purgeSummary({ edges }: PurgeResponse): string {
  if (!edges) return 'Request accepted. Edge confirmations unavailable.';
  if (!edges.length) return 'No registered edges. Eviction unconfirmed.';
  const pending = edges.filter((edge) => edge.confirmed !== true);
  const count = edges.length - pending.length;
  const summary =
    'File purge confirmed by ' + count + '/' + edges.length + ' edges.';
  return pending.length
    ? summary +
        ' Unconfirmed on ' +
        pending.map((edge) => edge.edgeId).join(', ') +
        '.'
    : summary;
}
