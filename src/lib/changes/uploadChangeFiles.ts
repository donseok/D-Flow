// 변화관리 첨부 업로드 루프 — 브라우저에서만 돈다(createBrowserClient). 파일 바이트를 서버 액션으로 넘기지 않는다(서버 액션 본문 1MB·
// Vercel 요청 본문 4.5MB 상한 — uploadIssueAttachments 와 같은 이유). 서버(prepareChangeUpload)가 정한 키와 서명 업로드 토큰으로 올린다.
//
// - 순차로 올리고, 실패(오류 결과·reject)도 결과로 바꿔 다음 파일로 간다 — 파일마다 결과 하나(fileIndex 는 files 의 위치).
//   재시도는 호출부가 실패분만 prepareChangeUpload 를 다시 불러 새 키로 올린다(같은 키를 다시 쓰지 않는다 — upsert:false 라 이미 있으면 실패한다).
// - 저장 Content-Type 은 앞 16바이트로 판정한 이미지 mime(PNG·JPEG·WebP·GIF), 아니면 application/octet-stream 이다. 브라우저가 주장한 type 은
//   쓰지 않는다. storage-js 는 Blob 본문이면 contentType 옵션 대신 Blob.type 을 multipart 에 실으므로 그 type 으로 다시 자른 Blob 을 넘긴다
//   (slice 는 바이트를 복사하지 않는다). 서버는 저장 때 바이트와 이 Content-Type 을 다시 본다(createChangePost·updateChangePost).
import { errMsg } from '@/lib/domain/format'
import { CHANGE_BUCKET, sniffImageMime } from '@/lib/domain/changePosts'

export type ChangeUploadOutcome = { fileIndex: number; ok: true } | { fileIndex: number; ok: false; error: string }

const HEAD_BYTES = 16
const OCTET = 'application/octet-stream'

async function storedContentType(file: Blob): Promise<string> {
  try {
    return sniffImageMime(new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer())) ?? OCTET
  } catch {
    return OCTET   // 앞부분을 못 읽으면 내려받기 전용으로 — 서버도 미리보기를 주지 않는다
  }
}

export async function uploadChangeFiles(uploads: { objectKey: string; token: string }[], files: readonly File[]): Promise<ChangeUploadOutcome[]> {
  const { createBrowserClient } = await import('@/lib/supabase/client')
  const sb = createBrowserClient()
  const results: ChangeUploadOutcome[] = []
  for (let i = 0; i < files.length; i++) {
    const file = files[i]!
    const target = uploads[i]
    if (!target) {
      results.push({ fileIndex: i, ok: false, error: 'no upload slot' })
      continue
    }
    try {
      const contentType = await storedContentType(file)
      const body = file.slice(0, file.size, contentType)
      const up = await sb.storage.from(CHANGE_BUCKET).uploadToSignedUrl(target.objectKey, target.token, body, { upsert: false, contentType })
      results.push(up.error ? { fileIndex: i, ok: false, error: up.error.message } : { fileIndex: i, ok: true })
    } catch (cause) {
      // 업로드는 결과 객체가 아니라 reject 로도 실패한다(네트워크 단절·배포 교체) — 흘리면 호출부가 표시 없이 멈춘다
      results.push({ fileIndex: i, ok: false, error: errMsg(cause) })
    }
  }
  return results
}
