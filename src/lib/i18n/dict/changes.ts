// 변화관리 화면 사전(한국어 단일). 화면 문구는 과제 7 에서 이 파일에 더한다.
// 읽기 로더·액션의 오류 문구(과제 4)와 쓰기 액션·업로드의 오류 문구(과제 5)는 화면도 같은 글자를 보이므로 서버 사전이 아니라 여기 둔다.
export const changesKo = {
  'nav.changes': '변화관리',
  'changes.loadFailed': '변화관리 글을 불러오지 못했습니다.',
  'changes.err.badCursor': '목록 위치가 올바르지 않습니다. 처음부터 다시 불러와 주세요.',
  'changes.err.linkFailed': '파일 링크를 만들지 못했습니다.',
  // 쓰기(과제 5) — 입력 검증·업로드 준비·RPC 사유 코드의 문구. {name} 은 fill 로 채운다
  'changes.err.titleRequired': '제목을 입력하세요.',
  'changes.err.titleTooLong': '제목은 120자까지 입력할 수 있습니다.',
  'changes.err.titleNewline': '제목은 한 줄로 입력하세요.',
  'changes.err.titleInvalid': '제목에 입력할 수 없는 문자가 있습니다.',
  'changes.err.bodyRequired': '내용을 입력하세요.',
  'changes.err.bodyTooLong': '내용은 3,000자까지 입력할 수 있습니다.',
  'changes.err.bodyInvalid': '내용에 입력할 수 없는 문자가 있습니다.',
  'changes.err.tooMany': '첨부는 10개까지 올릴 수 있습니다.',
  'changes.err.tooLarge': '{name}: 파일당 50MB까지 올릴 수 있습니다.',
  'changes.err.tooLargeAny': '파일당 50MB까지 올릴 수 있습니다.',
  'changes.err.fileDuplicate': '같은 파일이 두 번 들어 있습니다. 첨부를 다시 골라 주세요.',
  'changes.err.uploadFailed': '{name}을(를) 올리지 못했습니다.',
  'changes.err.uploadPrepare': '파일 올리기를 준비하지 못했습니다. 다시 시도해 주세요.',
  'changes.err.fileMissing': '올린 파일을 확인하지 못했습니다. 다시 올려 주세요.',
  'changes.err.conflict': '다른 사용자가 먼저 수정했습니다. 새로 불러온 뒤 다시 수정해 주세요.',
  'changes.err.requestReused': '이미 처리된 요청입니다. 목록을 새로 불러와 확인해 주세요.',
  'changes.err.saveFailed': '저장하지 못했습니다. 다시 시도해 주세요.',
} as const
