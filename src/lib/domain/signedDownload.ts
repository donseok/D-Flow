// 서명 URL 에 원본 이름 내려받기(download=)를 붙이는 한 곳 — 첨부를 내려주는 모든 액션이 쓴다.
// storage-js 의 createSignedUrl(…, { download: 이름 }) 은 쓰지 않는다: URLSearchParams 로 한 번 인코딩한 뒤 URL 전체를 encodeURI 로
// 다시 감싸 `%` 가 `%25` 가 된다 — storage-api 는 쿼리를 한 번만 풀어 헤더에 다시 인코딩하므로 한글 이름이 `%ED%91%9C…` 그대로 저장됐다.
// 여기서 encodeURIComponent 한 번만 하면 storage-api 가 원래 이름으로 풀어 filename* 에 싣는다(tests/rls/change-files-storage-api.test.ts 실측).

/** 강제 내려받기 — 이름이 있으면 그 이름으로, 비면 빈 download= (storage-api 가 `attachment;` 만 준다). */
export function withDownloadName(signedUrl: string, name: string | null | undefined): string {
  return `${signedUrl}${signedUrl.includes('?') ? '&' : '?'}download=${encodeURIComponent(name ?? '')}`
}
