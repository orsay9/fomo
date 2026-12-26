const korea = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

export const koreaTime = (milliseconds: number) => korea.format(milliseconds)

const day = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
export const koreaDateTime = (milliseconds: number) =>
  day.format(milliseconds).replaceAll('-', '.') + ' ' + koreaTime(milliseconds) + ' KST'
