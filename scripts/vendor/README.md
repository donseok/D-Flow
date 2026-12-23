# vendor — npm 저장소에 없는 꾸러미

## xlsx-0.20.3.tgz (SheetJS, Apache-2.0)

- 받은 곳: https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz (공식 배포처)
- 확인값: `sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==`
- 왜 여기 두나: npm 에는 0.18.5 까지만 있고, 그 판에는 만들어 낸 파일이 서버 프로세스를 오염시키는 취약점(CVE-2023-30533)과
  정규식이 오래 도는 취약점(CVE-2024-22363)이 있다. 배포처가 이 파일을 저장소에 두는 방법을 권한다.
- 올리는 법: 새 파일을 여기에 두고 `npm i --save file:scripts/vendor/xlsx-<판>.tgz`, 옛 파일은 지운다. 그다음 `tests/excel` 을 돌린다.
  이 판의 `sheet_to_json` 은 날짜 칸을 그 컴퓨터 시간대의 `Date` 로 돌려주므로 이 저장소는 쓰지 않고
  `readSheetRows`(`src/lib/excel/sheetRows.ts`)로 읽는다.
