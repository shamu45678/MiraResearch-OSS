function compactTitle(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([)）])/g, '$1')
    .replace(/([（(])\s+/g, '$1')
    .trim()
}

function hasCjk(value) {
  return /[\u4e00-\u9fff]/.test(String(value || ''))
}

function matchingClose(open) {
  return open === '（' ? '）' : ')'
}

function cleanJournalTitle(value) {
  let title = compactTitle(value)
  if (!hasCjk(title)) return title

  title = title
    .replace(/[（(]\s*(曾用名|原名)[:：][^（）()]*(?:[）)])?/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  let out = ''
  const stack = []
  for (const ch of title) {
    if (ch === '(' || ch === '（') {
      stack.push({ open: ch, pos: out.length })
      out += ch
    } else if (ch === ')' || ch === '）') {
      if (!stack.length) continue
      const top = stack.pop()
      out += matchingClose(top.open)
    } else {
      out += ch
    }
  }

  stack.reverse().forEach((item) => {
    const tail = out.slice(item.pos + 1).trim()
    if (!tail || /曾用名|原名/i.test(tail) || tail.length > 12) {
      out = out.slice(0, item.pos).trim()
    } else {
      out += matchingClose(item.open)
    }
  })

  return out
    .replace(/[（(]\s*[）)]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

module.exports = {
  cleanJournalTitle
}
