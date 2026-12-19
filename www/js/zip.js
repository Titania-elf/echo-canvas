/**
 * 轻量纯 JS ZIP 解压器：用于解析 NovelAI 返回的 PNG 压缩包
 * 支持 STORE (0) 与 DEFLATE (8，基于浏览器/Android WebView 原生 DecompressionStream)
 */
export async function extractFirstImageFromZip(uint8) {
  const view = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
  let offset = 0;

  while (offset + 30 <= uint8.byteLength) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) {
      break;
    }

    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    let compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);

    const nameBytes = uint8.subarray(offset + 30, offset + 30 + nameLen);
    const fileName = new TextDecoder().decode(nameBytes);
    const dataStart = offset + 30 + nameLen + extraLen;

    // Handle data descriptor flag (bit 3) when compSize is 0 in local header
    if ((flags & 0x08) !== 0 && compSize === 0) {
      const cdInfo = findInCentralDirectory(uint8, view, fileName);
      if (cdInfo) {
        compSize = cdInfo.compSize;
      }
    }

    const compressed = uint8.subarray(dataStart, dataStart + compSize);
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.webp')) {
      let rawBytes;
      if (method === 0) {
        rawBytes = compressed;
      } else if (method === 8) {
        rawBytes = await inflateRaw(compressed);
      } else {
        throw new Error(`不支持的压缩格式: ${method}`);
      }
      const mime = lower.endsWith('.jpg') || lower.endsWith('.jpeg')
        ? 'image/jpeg'
        : lower.endsWith('.webp')
          ? 'image/webp'
          : 'image/png';
      return { fileName, mime, bytes: rawBytes };
    }

    offset = dataStart + compSize;
    if ((flags & 0x08) !== 0) {
      // Skip optional data descriptor (12 or 16 bytes)
      if (offset + 4 <= uint8.byteLength && view.getUint32(offset, true) === 0x08074b50) {
        offset += 16;
      } else {
        offset += 12;
      }
    }
  }

  throw new Error('返回的压缩包中未找到图片文件');
}

function findInCentralDirectory(uint8, view, targetName) {
  // Find End of Central Directory record
  for (let i = uint8.byteLength - 22; i >= Math.max(0, uint8.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const cdOffset = view.getUint32(i + 16, true);
      const cdSize = view.getUint32(i + 12, true);
      let pos = cdOffset;
      const end = cdOffset + cdSize;
      while (pos + 46 <= end) {
        if (view.getUint32(pos, true) !== 0x02014b50) break;
        const compSize = view.getUint32(pos + 20, true);
        const nameLen = view.getUint16(pos + 28, true);
        const extraLen = view.getUint16(pos + 30, true);
        const commentLen = view.getUint16(pos + 32, true);
        const name = new TextDecoder().decode(uint8.subarray(pos + 46, pos + 46 + nameLen));
        if (name === targetName) {
          return { compSize };
        }
        pos += 46 + nameLen + extraLen + commentLen;
      }
      break;
    }
  }
  return null;
}

async function inflateRaw(compressedBytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前运行环境不支持内置解压，请升级安卓系统 WebView');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(compressedBytes);
  writer.close();
  const outBuf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(outBuf);
}
