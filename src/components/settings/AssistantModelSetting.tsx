import { Suspense } from 'react'
import type { UiPrefs } from '@/lib/domain/types'
import { listChatModels } from '@/lib/ai/llm-override'
import { AssistantModelSelect } from './AssistantModelSelect'

type Props = { account: Pick<UiPrefs, 'chatModelId'> | null }

export function AssistantModelSetting({ account }: Props) {
  return <Suspense fallback={null}><ModelOptions account={account} /></Suspense>
}

async function ModelOptions({ account }: Props) {
  const models = await listChatModels()
  return <AssistantModelSelect models={models} current={account?.chatModelId ?? null} unavailable={!account} />
}
