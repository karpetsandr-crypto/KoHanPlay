// Минимальный разбор формата Valve KeyValues (.vdf / .acf)

function parseVdf(input) {
  const text = String(input).replace(/^\s*\/\/.*$/gm, '');
  const tokens = [];
  const re = /"((?:[^"\\]|\\.)*)"|([{}])/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[2]) {
      tokens.push(m[2]);
    } else {
      tokens.push({
        s: m[1].replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c)),
      });
    }
  }

  let i = 0;
  function parseObject() {
    const obj = {};
    while (i < tokens.length) {
      const t = tokens[i];
      if (t === '}') {
        i++;
        return obj;
      }
      if (t === '{' || t === undefined) {
        i++;
        continue;
      }
      const key = t.s;
      i++;
      const v = tokens[i];
      if (v === '{') {
        i++;
        obj[key] = parseObject();
      } else if (v && typeof v === 'object') {
        obj[key] = v.s;
        i++;
      }
    }
    return obj;
  }

  return parseObject();
}

module.exports = { parseVdf };
