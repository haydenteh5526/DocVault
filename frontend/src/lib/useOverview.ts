import { useQuery } from '@tanstack/react-query'
import { getOverview } from './api'
import { useAuth } from './auth'

/**
 * The owner's overview, shared by every surface that shows attention (DocBot, Documents, the bell),
 * so they all print the same answer. Polls every 4 s while a document is being read.
 */
export function useOverview() {
  const { accountId } = useAuth()
  return useQuery({
    queryKey: ['overview', accountId],
    queryFn: getOverview,
    enabled: Boolean(accountId),
    staleTime: 15_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchInterval: query => (query.state.data?.processing ? 4_000 : false),
  })
}
