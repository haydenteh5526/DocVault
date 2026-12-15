import type { QueryClient } from '@tanstack/react-query'

// Navigation lets a list load finish. A write makes even an inactive or first load obsolete.
export async function refreshDocuments(client: QueryClient) {
  const list = { queryKey: ['documents'] }
  await client.cancelQueries(list)
  await client.invalidateQueries(list)
}

export async function refreshAfterRetry(client: QueryClient, id: string) {
  await Promise.all([
    refreshDocuments(client),
    client.invalidateQueries({ queryKey: ['overview'] }),
    client.invalidateQueries({ queryKey: ['document', id] }),
  ])
}
