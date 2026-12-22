/* Shared SVG compositor for the offline preview and the raster proof. No game state. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BettaRenderer = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  let serial = 0;
  const ALL_LAYERS = ['fill', 'shade', 'shine', 'line', 'root', 'pattern', 'edge'];
  const JOINT_CASES = [
    { key: 'red-plakat', label: 'ลูกหม้อแดง', english: 'RED PLAKAT', tail: 'plakat', bodyColor: '#c74234', finColor: '#c74234', iriColor: '#91c6bf', iriBody: .28, iriFin: .24, patternStrength: .28 },
    { key: 'turquoise-hmpk', label: 'HMPK เทอร์ควอยซ์', english: 'TURQUOISE HMPK', tail: 'hmpk', bodyColor: '#168f8d', finColor: '#168f8d', iriColor: '#7de2d8', iriBody: .72, iriFin: .65, patternStrength: .72 },
    { key: 'central-wild', label: 'ป่าภาคกลาง', english: 'CENTRAL WILD', tail: 'wildround', bodyColor: '#354c49', finColor: '#963e30', iriColor: '#72c6b5', iriBody: .65, iriFin: .38, patternStrength: .52, cheekColor: '#d9573c' },
    { key: 'isan-wild', label: 'ป่าอีสาน · ลายขวาง', english: 'ISAN WILD / CROSSBANDS', tail: 'wildround', bodyColor: '#27434b', finColor: '#31524f', iriColor: '#84d7d1', iriBody: .63, iriFin: .5, patternStrength: .95, cheekColor: '#cb6842' },
    { key: 'melano', label: 'เมลาโนดำ', english: 'MELANO BLACK', tail: 'plakat', bodyColor: '#131c21', finColor: '#131c21', iriColor: '#71878e', iriBody: .1, iriFin: .08, patternStrength: .08, edgeColor: '#080d12' },
    { key: 'blue-red', label: 'สองสี · ตัวน้ำเงิน ครีบแดง', english: 'BLUE BODY / RED FINS', tail: 'plakat', bodyColor: '#2863a7', finColor: '#c94935', iriColor: '#8cd6ce', iriBody: .53, iriFin: .24, patternStrength: .36, edgeColor: '#df472c' }
  ];
  const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const shade = (hex, factor) => '#' + hex.replace('#', '').match(/../g).map(v => Math.max(0, Math.min(255, Math.round(parseInt(v, 16) * factor))).toString(16).padStart(2, '0')).join('');
  const channels = hex => hex.replace('#', '').match(/../g).map(v => parseInt(v, 16));
  const mixColor = (a, b, weight) => '#' + channels(a).map((v, i) => Math.round(v * (1 - weight) + channels(b)[i] * weight).toString(16).padStart(2, '0')).join('');
  const brightness = hex => channels(hex).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
  function namespace(raw) {
    const prefix = `betta-v2-${++serial}-`;
    const ids = new Map(Array.from(raw.matchAll(/\bid="([^"]+)"/g), m => [m[1], prefix + m[1]]));
    return raw.replace(/\bid="([^"]+)"/g, (all, id) => `id="${ids.get(id)}"`)
      .replace(/url\(#([^)]+)\)/g, (all, id) => `url(#${ids.get(id) || id})`)
      .replace(/(\bhref|xlink:href)="#([^"]+)"/g, (all, attr, id) => `${attr}="#${ids.get(id) || id}"`);
  }
  function split(raw) {
    const viewBox = raw.match(/\bviewBox="([^"]+)"/)?.[1] || '-80 -800 2100 1600';
    const defs = (raw.match(/<defs\b[\s\S]*?<\/defs>/g) || []).map(s => s.replace(/^<defs[^>]*>|<\/defs>$/g, '')).join('');
    const content = raw.replace(/<defs\b[\s\S]*?<\/defs>/g, '');
    const layers = {};
    const tokens = /<g\b[^>]*>|<\/g\s*>/g;
    let depth = 0, start = 0, id = '';
    for (const match of content.matchAll(tokens)) {
      if (match[0].startsWith('</')) {
        if (--depth === 0 && id) layers[id] = content.slice(start, match.index + match[0].length);
      } else {
        if (depth++ === 0) { start = match.index; id = match[0].match(/\bid="([^"]+)"/)?.[1]?.replace(/^betta-v2-\d+-/, '') || ''; }
      }
    }
    return { viewBox, defs, layers };
  }
  function create(bundle) {
    const { assets, manifest } = bundle;
    function part(file, options = {}) {
      if (!assets[file]) throw new Error('Missing SVG asset: ' + file);
      const raw = namespace(assets[file]);
      const { viewBox, defs, layers } = split(raw);
      if (options.original) return { viewBox, inner: `<defs>${defs}</defs>` + Object.values(layers).join('') };
      const enabled = new Set(options.layers || ALL_LAYERS);
      const token = `paint-${++serial}`;
      const bounds = viewBox.split(/\s+/).map(Number);
      const [x, y, width, height] = bounds;
      let definitions = defs;
      if (options.bodySurface && layers.root) {
        const rootGradients = new Set(Array.from(layers.root.matchAll(/url\(#([^)]+)\)/g), match => match[1]));
        for (const rootGradient of rootGradients) {
          const gradientBlock = new RegExp('<linearGradient\\b[^>]*\\bid="' + rootGradient + '"[^>]*>[\\s\\S]*?<\\/linearGradient>');
          // Hold body pigment across the actual boundary, then fade OUTWARD.
          // This also keeps antialiased body/fin coverage from forming a gap.
          definitions = definitions.replace(gradientBlock, value => value.replace(/stop-opacity="0?\.93"/g, 'stop-opacity="1"').replace(/offset="0?\.(?:22|35)"/g, 'offset=".5"'));
        }
      }
      const painted = [];
      const clearPectoral = /^fish\/fins\/pectoral-(?:f[0-2]|flare)\.svg$/.test(file);
      const caudalRoot = file.startsWith('fish/caudal/');
      const fin = options.color || '#c74234';
      const body = options.bodyColor || fin;
      const pectoralTint = clearPectoral ? mixColor(fin, shade(body, .65), .65) : fin;
      // A clear membrane transmits the dark flank; even bright fin genes must
      // not turn a melano pectoral into a pale disc. Rays retain a faint tint.
      const base = clearPectoral ? shade(pectoralTint, Math.min(.8, brightness(body) * .72 / Math.max(1, brightness(pectoralTint)))) : fin;
      const iri = clearPectoral ? pectoralTint : options.iriColor || '#8dcbd0';
      let pectoralMask = '';
      if (clearPectoral) {
        pectoralMask = `${token}-pectoral-base`;
        definitions += `<linearGradient id="${pectoralMask}-fade" gradientUnits="userSpaceOnUse" x1="300" y1="0" x2="322" y2="0"><stop stop-color="#ffffff" stop-opacity="0"/><stop offset="1" stop-color="#ffffff"/></linearGradient><mask id="${pectoralMask}" maskUnits="userSpaceOnUse" x="${x-5}" y="${y-5}" width="${width+10}" height="${height+10}" style="mask-type:alpha"><rect x="300" y="${y-5}" width="${Math.max(0, x+width+5-300)}" height="${height+10}" fill="url(#${pectoralMask}-fade)"/></mask>`;
      }
      const rootFeather = caudalRoot ? `${token}-root-feather` : '';
      if (rootFeather) {
        // Feather every edge of the pigment plate, staying inside the fin.
        const silhouette = layers.fill?.match(/\bd="([^"]+)"/)?.[1];
        definitions += `<filter id="${rootFeather}" filterUnits="userSpaceOnUse" x="${x-30}" y="${y-30}" width="${width+60}" height="${height+60}" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="8"/></filter>`;
        if (silhouette) definitions += `<clipPath id="${rootFeather}-clip"><path d="${silhouette}"/></clipPath>`;
      }
      function gradient(id, color) {
        // Every part samples the SAME body-space y. Caudal translation has dy0.
        const scaleY = options.gradientScaleY || 1;
        const offsetY = options.gradientOffsetY || 0;
        definitions += `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${(-300 - offsetY) / scaleY}" x2="0" y2="${(300 - offsetY) / scaleY}"><stop stop-color="${shade(color, .76)}"/><stop offset=".5" stop-color="${color}"/><stop offset="1" stop-color="${shade(color, .70)}"/></linearGradient>`;
      }
      gradient(token + '-base', base); gradient(token + '-body', body);
      // The caudal already sits beneath the body's authored tail alpha fade.
      // Keep its fill continuous there; an opaque body-shaped replacement
      // would end at x1012 and recreate a hard tab above the tail shoulder.
      const outsideBody = options.bodySurface && !caudalRoot ? `${token}-outside-body` : '';
      // Admit fin colour gradually through the same terminal body feather;
      // binary subtraction here would expose red abruptly at x1012.
      if (outsideBody) definitions += `<linearGradient id="${outsideBody}-fade" gradientUnits="userSpaceOnUse" x1="960" y1="0" x2="1012" y2="0"><stop stop-color="#000000"/><stop offset="1" stop-color="#000000" stop-opacity="0"/></linearGradient><mask id="${outsideBody}" maskUnits="userSpaceOnUse" x="${x-5}" y="${y-5}" width="${width+10}" height="${height+10}" style="mask-type:luminance"><rect x="${x-5}" y="${y-5}" width="${width+10}" height="${height+10}" fill="#ffffff"/><path d="${options.bodySurface}" fill="url(#${outsideBody}-fade)"${options.bodySurfaceTransform ? ` transform="${options.bodySurfaceTransform}"` : ''}/></mask>`;
      function masked(name, paint, opacity = 1, blend = '') {
        if (!layers[name] || !enabled.has(name) || opacity <= 0) return;
        const id = `${token}-${name}`;
        const feather = name === 'root' && rootFeather;
        definitions += `<mask id="${id}" maskUnits="userSpaceOnUse" x="${x - 5}" y="${y - 5}" width="${width + 10}" height="${height + 10}" style="mask-type:alpha">${feather ? `<g filter="url(#${rootFeather})">${layers[name]}</g>` : layers[name]}</mask>`;
        painted.push(`<g data-render-layer="${name}" opacity="${opacity}"${blend ? ` style="mix-blend-mode:${blend}"` : ''}${feather ? ` clip-path="url(#${rootFeather}-clip)"` : ''}${(name === 'fill' || name === 'edge') && outsideBody ? ` mask="url(#${outsideBody})"` : ''}><rect x="${x - 5}" y="${y - 5}" width="${width + 10}" height="${height + 10}" fill="${paint}" mask="url(#${id})"/></g>`);
      }
      if (layers.art) painted.push(layers.art);
      masked('fill', `url(#${token}-base)`);
      // Body pigment blends over the fin base through the authored alpha ramp.
      if (!clearPectoral) masked('root', `url(#${token}-body)`);
      if (!clearPectoral && !caudalRoot && options.bodySurface && layers.root && enabled.has('root')) {
        // Covered fin pigment receives BODY colour, following its tail alpha.
        const protect = `${token}-body-surface`, alpha = `${token}-embedded-fin`;
        // Match the body's tail feather, including female fin transforms.
        // Dorsal/anal trailing flaps overlap the caudal: a fully opaque plate
        // clipped at the body's x1012 endpoint would leave a square blue tab.
        definitions += `<linearGradient id="${protect}-fade" gradientUnits="userSpaceOnUse" x1="960" y1="0" x2="1012" y2="0"><stop stop-color="#ffffff"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient><mask id="${protect}" maskUnits="userSpaceOnUse" x="${x-5}" y="${y-5}" width="${width+10}" height="${height+10}" style="mask-type:alpha"><path d="${options.bodySurface}" fill="url(#${protect}-fade)"${options.bodySurfaceTransform ? ` transform="${options.bodySurfaceTransform}"` : ''}/></mask><mask id="${alpha}" maskUnits="userSpaceOnUse" x="${x-5}" y="${y-5}" width="${width+10}" height="${height+10}" style="mask-type:alpha">${layers.fill}</mask>`;
        painted.push(`<g data-render-layer="root" data-root-direction="body-to-fin" mask="url(#${protect})"><rect x="${x-5}" y="${y-5}" width="${width+10}" height="${height+10}" fill="url(#${token}-body)" mask="url(#${alpha})"/></g>`);
      }
      if (layers.shade && enabled.has('shade')) painted.push(`<g data-render-layer="shade" style="mix-blend-mode:multiply">${layers.shade}</g>`);
      masked('shine', iri, options.iriStrength ?? .38, clearPectoral ? '' : 'screen');
      masked('pattern', iri, options.patternStrength ?? .5, 'screen');
      if (!options.edgeAfterLine) masked('edge', options.edgeColor || shade(base, .65));
      if (clearPectoral) masked('line', shade(pectoralTint, 1.25));
      else if (layers.line && enabled.has('line')) painted.push(`<g data-render-layer="line">${layers.line}</g>`);
      if (options.edgeAfterLine) masked('edge', options.edgeColor || shade(base, .65));
      return { viewBox, inner: `<defs>${definitions}</defs><g data-source="${esc(file)}"${pectoralMask ? ` mask="url(#${pectoralMask})"` : ''}>${painted.join('')}</g>` };
    }
    function assetSVG(file, options = {}) {
      const result = part(file, options);
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${result.viewBox}" role="img" aria-label="${esc(file.split('/').pop())}">${result.inner}</svg>`;
    }
    function composeFish(options = {}) {
      const o = { body: 'taphian', tail: 'plakat', frame: 'f0', bodyColor: '#c74234', finColor: '#c74234', iriColor: '#91c6bf', iriBody: .35, iriFin: .35, patternStrength: .5, pectoral: 'pectoral', ...options };
      const short = ['wildround', 'plakat', 'hmpk', 'spade'].includes(o.tail);
      const dorsal = o.tail === 'doubletail' ? 'dorsal-double' : short ? 'dorsal-short' : 'dorsal-long';
      const anal = short ? 'anal-short' : 'anal-long';
      const pelvic = short ? 'pelvic-short' : 'pelvic-long';
      const caudal = manifest.fish.caudal[o.tail];
      const frame = o.overlay && o.overlay !== 'none' ? 'f0' : o.frame;
      const caudalFile = frame === 'flare' ? caudal.flare : caudal.frames[Number(frame.slice(1)) % 4];
      const bodySource = assets[manifest.fish.body[o.body]];
      const bodySurface = bodySource.match(/<clipPath\b[^>]*>\s*<path[^>]*\bd="([^"]+)"/)?.[1];
      const settings = (isFin, more = {}) => ({ color: isFin ? o.finColor : o.bodyColor, bodyColor: o.bodyColor, iriColor: o.iriColor, iriStrength: isFin ? o.iriFin : o.iriBody, patternStrength: isFin ? o.patternStrength : 0, edgeColor: isFin ? o.edgeColor : undefined, layers: o.layers, ...more });
      const draw = (file, isFin, transform = '', more = {}) => {
        const p = part(file, settings(isFin, file.includes('/pelvic-') ? { edgeColor: '#ffffff', edgeAfterLine: true, ...more } : more));
        return `<g data-part="${esc(file)}"${transform ? ` transform="${transform}"` : ''}>${p.inner}</g>`;
      };
      const finFile = key => frame === 'flare' ? manifest.fish.fins[key].flare : manifest.fish.fins[key].frames[manifest.fish.fins[key].loop[Number(frame.slice(1)) % 4]];
      const finDraw = key => {
        const scale = o.female ? (key.startsWith('pelvic-') ? .75 : .6) : 1;
        const [ax, ay] = manifest.fish.fins[key].anchor;
        return draw(finFile(key), true, scale === 1 ? '' : `translate(${ax} ${ay}) scale(${scale}) translate(${-ax} ${-ay})`, { gradientScaleY: scale, gradientOffsetY: ay * (1 - scale), bodySurface, bodySurfaceTransform: scale === 1 ? '' : `translate(${ax} ${ay}) scale(${1/scale}) translate(${-ax} ${-ay})` });
      };
      const caudalDepth = manifest.bodyVariants?.[o.body]?.caudalScaleY || 1;
      const tailScale = o.female ? .5 : 1;
      let tailArt = draw(caudalFile, true, '', { gradientScaleY: caudalDepth * tailScale, bodySurface, bodySurfaceTransform: `scale(${1/tailScale} ${1/(caudalDepth*tailScale)}) translate(-1000 0)` });
      if (o.overlay && o.overlay !== 'none') {
        const file = manifest.fish.overlay[`${o.overlay}-${o.tail}`];
        tailArt += draw(file, true, '', { color: o.overlay === 'crescent' ? '#d2543a' : '#f3e9cf', patternStrength: 0 });
      }
      if (o.damage) {
        const id = `damage-${++serial}`, [x, y, w, h] = part(caudalFile, { original: true }).viewBox.split(/\s+/).map(Number);
        const cuts = part(manifest.fish.overlay['torn-' + o.damage], { original: true });
        // Source masks are white=remove. Convert their white paint to black luminance.
        const black = cuts.inner.replace(/#ffffff|#fff\b|\bwhite\b/g, '#000000');
        tailArt = `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff"/><svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 1000 1000" preserveAspectRatio="none">${black}</svg></mask></defs><g mask="url(#${id})">${tailArt}</g>`;
      }
      let content = `<g data-fin-sheet="back" opacity=".93"><g transform="translate(1000 0) scale(${tailScale} ${caudalDepth * tailScale})">${tailArt}</g>${finDraw(dorsal)}${finDraw(anal)}${finDraw(pelvic)}</g>`;
      if (frame === 'flare') content += draw(manifest.fish.head['beard-flare'].file, false);
      content += draw(manifest.fish.body[o.body], false);
      content += draw(manifest.fish.head[frame === 'flare' ? 'operculum-flare' : 'operculum'].file, false);
      if (o.cheekColor) content += draw(manifest.fish.head['cheek-bars'].file, false, '', { color: o.cheekColor, iriStrength: 0 });
      if (o.eggSpot) content += draw(manifest.fish.overlay['egg-spot'], false, '', { color: '#faf4e8', iriStrength: 0 });
      content += draw(manifest.fish.head[o.dead ? 'eye-dead' : 'eye'].file, false);
      content += `<g opacity=".93">${draw(finFile(o.pectoral), true)}</g>`;
      if (o.anchors) content += `<g fill="none" stroke="#284b46" stroke-width="2"><path d="M0 0H1000" stroke-dasharray="10 10"/>${[[0,0],[1000,0],[630,-124],[370,132],[320,130],[300,30]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="8" fill="#fff"/>`).join('')}</g>`;
      const viewBox = o.viewBox || '-60 -420 1740 850';
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="${esc(o.label || o.tail + ' ' + frame)}" data-frame="${frame}" data-body="${o.body}" data-tail="${o.tail}"><title>${esc(o.label || o.tail)}</title>${content}</svg>`;
    }
    return { part, assetSVG, composeFish };
  }
  return { create, JOINT_CASES, ALL_LAYERS, shade };
});
