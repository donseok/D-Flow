import { Suspense } from 'react'
import type { UiPrefs } from '@/lib/domain/types'
import { getAccountPrefs } from '@/app/actions/preferences'
import { listChatModels } from '@/lib/ai/llm-override'
import { AssistantModelSelect } from './AssistantModelSelect'

type Props = { account?: Pick<UiPrefs, 'chatModelId'> | null }

export function AssistantModelSetting({ account }: Props) {
  return <Suspense fallback={null}><ModelOptions account={account} /></Suspense>
}

async function ModelOptions({ account }: Props) {
  const [prefs, models] = await Promise.all([
    account === undefined ? getAccountPrefs({ strict: true }).catch(() => null) : account,
    listChatModels(),
  ])
  return <AssistantModelSelect models={models} current={prefs?.chatModelId ?? null} unavailable={!prefs} />
}
