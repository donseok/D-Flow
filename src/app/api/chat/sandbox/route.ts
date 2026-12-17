import { SANDBOX_FRAME_HTML } from '@/lib/ai/code-sandbox/frame-source'

// srcdoc은 앱의 nonce 정책을 상속하므로 별도 문서에서만 Worker 실행을 허용한다.
// 요청 데이터와 사용자 코드는 HTML에 넣지 않고 준비된 프레임에 메시지로 전달한다.
export function GET() {
  return new Response(SANDBOX_FRAME_HTML, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}
