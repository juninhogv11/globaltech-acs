// Leitura e gravação de .zip/.kmz com o compressor do próprio navegador, no lugar do JSZip (sem CDN).
// Só o que o editor usa: JSZip.loadAsync(arquivo), zip.files, zip.file(nome, texto) e zip.generateAsync({ mimeType }).
const JSZip = (() => {
  const MAX_ABERTO = 150 * 1024 * 1024;
  const TABELA = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
  const crc32 = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = TABELA[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };

  async function passar(bytes, fluxo, max = Infinity) {
    const leitor = new Blob([bytes]).stream().pipeThrough(fluxo).getReader();
    const partes = [];
    let total = 0;
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      total += value.length;
      if (total > max) { leitor.cancel(); throw new Error('arquivo grande demais'); }
      partes.push(value);
    }
    return new Uint8Array(await new Blob(partes).arrayBuffer());
  }

  class Zip {
    files = {};

    file(name, texto) {
      this.files[name] = { name, dir: false, dados: new TextEncoder().encode(texto), async: async () => texto };
      return this;
    }

    async generateAsync({ mimeType = 'application/zip' } = {}) {
      const partes = [], central = [];
      let pos = 0;
      for (const f of Object.values(this.files)) {
        const nome = new TextEncoder().encode(f.name), comp = await passar(f.dados, new CompressionStream('deflate-raw'));
        // campos comuns ao cabeçalho local e ao diretório central: versão, UTF-8, deflate, data 01/01/1980, crc, tamanhos
        const comum = new DataView(new ArrayBuffer(26));
        [[0, 20], [2, 0x0800], [4, 8], [6, 0], [8, 33]].forEach(([o, v]) => comum.setUint16(o, v, true));
        [[10, crc32(f.dados)], [14, comp.length], [18, f.dados.length]].forEach(([o, v]) => comum.setUint32(o, v, true));
        comum.setUint16(22, nome.length, true);
        partes.push(new Uint8Array([0x50, 0x4b, 3, 4]), comum.buffer, nome, comp);
        const resto = new DataView(new ArrayBuffer(14));
        resto.setUint32(10, pos, true);
        central.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), comum.buffer, resto.buffer, nome);
        pos += 30 + nome.length + comp.length;
      }
      const n = Object.keys(this.files).length, tam = new Blob(central).size;
      const fim = new DataView(new ArrayBuffer(22));
      fim.setUint32(0, 0x06054b50, true);
      fim.setUint16(8, n, true); fim.setUint16(10, n, true);
      fim.setUint32(12, tam, true); fim.setUint32(16, pos, true);
      return new Blob([...partes, ...central, fim.buffer], { type: mimeType });
    }

    static async loadAsync(arquivo) {
      const buf = new Uint8Array(await arquivo.arrayBuffer()), v = new DataView(buf.buffer), zip = new Zip();
      let e = buf.length - 22;
      while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
      if (e < 0) throw new Error('não é um arquivo KMZ/zip');
      let p = v.getUint32(e + 16, true);
      for (let i = v.getUint16(e + 10, true); i > 0 && p + 46 <= buf.length && v.getUint32(p, true) === 0x02014b50; i--) {
        const metodo = v.getUint16(p + 10, true), tam = v.getUint32(p + 20, true), off = v.getUint32(p + 42, true);
        const ln = v.getUint16(p + 28, true);
        const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + ln));
        zip.files[name] = {
          name, dir: name.endsWith('/'),
          async: async () => {
            const ini = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true), dados = buf.subarray(ini, ini + tam);
            if (metodo !== 0 && metodo !== 8) throw new Error('compressão do KMZ não suportada');
            return new TextDecoder().decode(metodo ? await passar(dados, new DecompressionStream('deflate-raw'), MAX_ABERTO) : dados);
          },
        };
        p += 46 + ln + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
      }
      return zip;
    }
  }
  return Zip;
})();
