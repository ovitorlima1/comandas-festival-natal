/*
 * Leitura do número da comanda a partir da foto do cartão.
 *
 * O número fica numa etiqueta amarela no canto do cartão. A estratégia é:
 *   1. achar a maior mancha amarela "sólida" da foto (a etiqueta);
 *   2. recortar, ampliar e binarizar só essa área;
 *   3. rodar o Tesseract (no próprio navegador) aceitando apenas dígitos;
 *   4. se não der certo, tentar a foto inteira.
 * Nada é enviado a serviços externos: o OCR roda no aparelho.
 */
(function () {
  const DIGITOS_ESPERADOS = 10; // o cartão de exemplo tem 10 dígitos (ex.: 3273648651)
  let workerPromise = null;

  function getWorker() {
    if (!workerPromise) {
      workerPromise = (async () => {
        const w = await Tesseract.createWorker('eng');
        await w.setParameters({ tessedit_char_whitelist: '0123456789' });
        return w;
      })().catch((e) => { workerPromise = null; throw e; });
    }
    return workerPromise;
  }

  async function carregarImagem(file) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        return img;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  }

  function canvasDe(img, maxLado) {
    const w0 = img.width, h0 = img.height;
    const s = Math.min(1, maxLado / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.round(w0 * s);
    c.height = Math.round(h0 * s);
    c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  function amarelo(r, g, b) {
    return r > 170 && g > 160 && b < 175 && (r + g) / 2 - b > 45 && Math.abs(r - g) < 45;
  }

  // Encontra a etiqueta amarela. Retorna {x,y,w,h} em pixels do canvas, ou null.
  function acharEtiqueta(canvas) {
    const { width: W, height: H } = canvas;
    const px = canvas.getContext('2d').getImageData(0, 0, W, H).data;
    const cel = Math.max(3, Math.round(Math.max(W, H) / 160));
    const gw = Math.ceil(W / cel), gh = Math.ceil(H / cel);
    const grade = new Uint8Array(gw * gh);

    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        let sim = 0, tot = 0;
        for (let y = gy * cel; y < Math.min(H, (gy + 1) * cel); y++) {
          for (let x = gx * cel; x < Math.min(W, (gx + 1) * cel); x++) {
            const i = (y * W + x) * 4;
            tot++;
            if (amarelo(px[i], px[i + 1], px[i + 2])) sim++;
          }
        }
        // Célula "sólida": a maior parte é amarela (descarta as letras finas do texto do cartão)
        grade[gy * gw + gx] = sim / tot > 0.55 ? 1 : 0;
      }
    }

    // Componentes conexos na grade
    const visto = new Uint8Array(gw * gh);
    let melhor = null;
    const fila = [];
    for (let i = 0; i < grade.length; i++) {
      if (!grade[i] || visto[i]) continue;
      let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1, area = 0;
      fila.length = 0;
      fila.push(i);
      visto[i] = 1;
      while (fila.length) {
        const k = fila.pop();
        const x = k % gw, y = (k / gw) | 0;
        area++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        const viz = [k - 1, k + 1, k - gw, k + gw];
        for (const n of viz) {
          if (n < 0 || n >= grade.length || visto[n] || !grade[n]) continue;
          if ((n === k - 1 && x === 0) || (n === k + 1 && x === gw - 1)) continue;
          visto[n] = 1;
          fila.push(n);
        }
      }
      const w = maxX - minX + 1, h = maxY - minY + 1;
      const proporcao = Math.max(w, h) / Math.min(w, h);
      const preenchimento = area / (w * h);
      if (area < 12 || proporcao < 1.6 || proporcao > 9 || preenchimento < 0.45) continue;
      if (!melhor || area > melhor.area) melhor = { area, minX, minY, w, h };
    }
    if (!melhor) return null;
    return {
      x: melhor.minX * cel,
      y: melhor.minY * cel,
      w: melhor.w * cel,
      h: melhor.h * cel,
      vertical: melhor.h > melhor.w,
    };
  }

  // Recorta, gira (se preciso), amplia e binariza (Otsu) com borda branca
  function prepararRecorte(origem, r, rotacao) {
    const pad = Math.round(Math.min(r.w, r.h) * 0.04);
    const sx = r.x + pad, sy = r.y + pad, sw = r.w - pad * 2, sh = r.h - pad * 2;
    const horizontal = rotacao % 180 === 0;
    const altAlvo = 110;
    const escala = altAlvo / (horizontal ? sh : sw);
    const dw = Math.round((horizontal ? sw : sh) * escala);
    const dh = Math.round((horizontal ? sh : sw) * escala);
    const borda = 24;

    const c = document.createElement('canvas');
    c.width = dw + borda * 2;
    c.height = dh + borda * 2;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.save();
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((rotacao * Math.PI) / 180);
    const w = horizontal ? dw : dh, h = horizontal ? dh : dw;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(origem, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
    ctx.restore();
    binarizar(c, borda);
    return c;
  }

  function binarizar(c, borda = 0) {
    const ctx = c.getContext('2d');
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    const hist = new Array(256).fill(0);
    const cinza = new Uint8Array(d.length / 4);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      // canal azul dá o maior contraste entre dígito escuro e fundo amarelo
      const v = Math.round(0.3 * d[i] + 0.3 * d[i + 1] + 0.4 * d[i + 2]);
      cinza[p] = v;
      const x = p % c.width, y = (p / c.width) | 0;
      if (x >= borda && y >= borda && x < c.width - borda && y < c.height - borda) hist[v]++;
    }
    const total = hist.reduce((a, b) => a + b, 0);
    let soma = 0;
    for (let t = 0; t < 256; t++) soma += t * hist[t];
    let sB = 0, wB = 0, maxVar = 0, limiar = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sB += t * hist[t];
      const mB = sB / wB, mF = (soma - sB) / wF;
      const v = wB * wF * (mB - mF) * (mB - mF);
      if (v > maxVar) { maxVar = v; limiar = t; }
    }
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const v = cinza[p] > limiar ? 255 : 0;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
  }

  function candidatosDe(texto) {
    const linhas = texto.split('\n').map((l) => l.replace(/\s+/g, '')).filter(Boolean);
    const runs = [];
    for (const l of linhas) for (const m of l.matchAll(/\d{6,14}/g)) runs.push(m[0]);
    return runs;
  }

  function escolher(runs) {
    const exato = runs.find((r) => r.length === DIGITOS_ESPERADOS);
    if (exato) return { numero: exato, certeza: true };
    const perto = runs
      .filter((r) => Math.abs(r.length - DIGITOS_ESPERADOS) <= 2)
      .sort((a, b) => Math.abs(a.length - DIGITOS_ESPERADOS) - Math.abs(b.length - DIGITOS_ESPERADOS));
    if (perto.length) return { numero: perto[0], certeza: false };
    return null;
  }

  async function reconhecer(canvas, psm) {
    const w = await getWorker();
    await w.setParameters({ tessedit_pageseg_mode: String(psm) });
    const { data } = await w.recognize(canvas);
    return data.text || '';
  }

  /**
   * Lê o número da comanda de uma foto.
   * @returns {Promise<{numero: string|null, certeza: boolean}>}
   */
  async function lerNumeroComanda(file, aoProgredir = () => {}) {
    aoProgredir('Preparando a foto…');
    const img = await carregarImagem(file);
    const grande = canvasDe(img, 1800);
    const pequeno = canvasDe(img, 700);
    const etiqueta = acharEtiqueta(pequeno);

    aoProgredir('Carregando o leitor (só na 1ª vez demora)…');
    await getWorker();

    if (etiqueta) {
      const k = grande.width / pequeno.width;
      const r = { x: etiqueta.x * k, y: etiqueta.y * k, w: etiqueta.w * k, h: etiqueta.h * k };
      const rotacoes = etiqueta.vertical ? [90, 270] : [0, 180];
      for (const rot of rotacoes) {
        aoProgredir('Lendo a etiqueta amarela…');
        const recorte = prepararRecorte(grande, r, rot);
        const achado = escolher(candidatosDe(await reconhecer(recorte, 7)));
        if (achado?.certeza) return achado;
        if (achado && rot === rotacoes[rotacoes.length - 1]) return achado;
      }
    }

    aoProgredir('Procurando o número na foto inteira…');
    const inteira = canvasDe(img, 1600);
    binarizar(inteira);
    const achado = escolher(candidatosDe(await reconhecer(inteira, 11)));
    return achado || { numero: null, certeza: false };
  }

  /** Reduz a foto para guardar junto do cadastro (JPEG ~100–200 KB). */
  async function comprimirFoto(file, maxLado = 1100, qualidade = 0.72) {
    const img = await carregarImagem(file);
    return canvasDe(img, maxLado).toDataURL('image/jpeg', qualidade);
  }

  // Pré-carrega o OCR em segundo plano para a primeira leitura ser rápida
  function aquecer() {
    if (window.Tesseract) getWorker().catch(() => {});
  }

  window.OCRComanda = { lerNumeroComanda, comprimirFoto, aquecer, DIGITOS_ESPERADOS };
})();
