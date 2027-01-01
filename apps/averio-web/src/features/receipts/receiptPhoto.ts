// Work in portrait coordinates. A long horizontal slip is initially turned left.
// The barcode near the footer gives a direction cue independent of EXIF.
export function inspectPaper(data: Uint8ClampedArray, w: number, h: number) {
    const gray = (x: number, y: number) => {
        const i = 4 * (y * w + x);
        return (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
    };
    const bands: { y: number; left: number; right: number }[] = [];
    let dark = 0, contrast = 0, strongest = 0, footer = 0;
    for (let y = 0; y < h - 4; y += 4) {
        const strip: number[] = [];
        for (let x = 0; x < w - 4; x += 4) {
            let value = 0;
            for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) value += gray(x+k, y+j);
            strip.push(value / 16);
        }
        const sorted = [...strip].sort((a,b) => a-b);
        const paper = sorted[Math.floor(strip.length * .85)];
        const bg = sorted[Math.floor(strip.length * .08)];
        if (paper < 165) dark++;
        contrast += paper - bg;
        if (paper - bg < 32 || bg > 185) continue;
        const above = (v: number) => v > bg + .48 * (paper-bg);
        const left = strip.findIndex(above) * 4;
        const right = (strip.length - strip.reverse().findIndex(above)) * 4;
        if (right-left > w*.17 && right-left < w*.98 && left >= 0
            && strip.filter(above).length * 4 > .64 * (right-left)) bands.push({ y, left, right });
    }
    const median = (a: number[]) => a.sort((a,b) => a-b)[Math.floor(a.length/2)];
    const width = median(bands.map(b => b.right-b.left));
    const good = bands.filter(b => Math.abs(b.right-b.left-width) < width*.18);
    const top = good[0]?.y ?? 0, bottom = good.at(-1)?.y ?? h;
    const reliable = bottom-top > h*.53 && good.length*4 > (bottom-top)*.72;
    const n = Math.max(1, Math.floor(good.length/5));
    const edge = (end: boolean, side: 'left'|'right') =>
        median((end ? good.slice(-n) : good.slice(0,n)).map(b => b[side]));
    const middle = reliable ? (edge(false,'left')+edge(false,'right'))/2 : w/2;
    const span = reliable ? width : w;
    // Look for persistent high-frequency vertical bars, avoiding the paper edges.
    for (let y = 0; y < h-5; y+=2) {
        let score = 0;
        for (let x = Math.max(1,Math.floor(middle-span*.38)); x < Math.min(w,middle+span*.38); x++) {
            const diff = (row: number) => gray(x,row)-gray(x-1,row);
            if (Math.abs(diff(y)) > 32 && diff(y)*diff(y+4) > 900) score++;
        }
        if (score > strongest) { strongest = score; footer = y; }
    }
    const pad = Math.max(6,span*.05);
    const crop = reliable ? {
        top: Math.max(0,(top-pad)/h), bottom: Math.min(1,(bottom+pad)/h),
        left: Math.max(0,(edge(false,'left')-pad)/w), right: Math.min(1,(edge(false,'right')+pad)/w),
        leftEnd: Math.max(0,(edge(true,'left')-pad)/w), rightEnd: Math.min(1,(edge(true,'right')+pad)/w),
    } : null;
    const directed = strongest > span*.12 && (footer < h*.32 || footer > h*.68);
    return { crop, flip: directed && footer < h*.32, enhance: dark > h/8,
        warning: !directed || !reliable || contrast*4/h < 40 || span < 100 };
}

// Printed lines create alternating dense and blank bands. Compare the variation
// in edge density along both axes so a square photo can still be oriented.
export function sidewaysText(data: Uint8ClampedArray, width: number, height: number) {
    const rows = new Float32Array(height), columns = new Float32Array(width);
    let edges = 0;
    for (let y=1; y<height; y++) for (let x=1; x<width; x++) {
        const i = (y*width+x)*4;
        const green = data[i+1];
        if (Math.abs(green-data[i-3]) + Math.abs(green-data[i+1-width*4]) < 62) continue;
        rows[y]++;
        columns[x]++;
        edges++;
    }
    const variation = (values: Float32Array) => {
        // Pool nearby pixels to suppress gaps between individual letters.
        const mean = 5*edges/values.length;
        let variation = 0;
        for (let i=4; i<values.length; i++) {
            const count = values[i]+values[i-1]+values[i-2]+values[i-3]+values[i-4];
            variation += Math.min(2,Math.abs(count/mean-1));
        }
        return variation/values.length;
    };
    if (edges > width*height*.012) {
        const horizontal = variation(rows), vertical = variation(columns);
        if (vertical > horizontal*1.6) return true;
        if (horizontal > vertical*1.6) return false;
    }
    return width > height*1.25;
}

export async function preparePhoto(file: File, turns: number, trim: boolean, brighten: boolean) {
    const source = await createImageBitmap(file);
    try {
        if (source.width*source.height > 24000000 || Math.max(source.width,source.height)>12000) throw Error();
        const sample = document.createElement('canvas');
        const ratio = Math.min(1, 960 / Math.max(source.width,source.height));
        sample.width = Math.max(1,Math.round(source.width*ratio));
        sample.height = Math.max(1,Math.round(source.height*ratio));
        const context = sample.getContext('2d')!;
        context.drawImage(source,0,0,sample.width,sample.height);
        const horizontal = sidewaysText(context.getImageData(0,0,sample.width,sample.height).data,sample.width,sample.height);
        const w = horizontal ? source.height : source.width, h = horizontal ? source.width : source.height;
        function portrait(scale: number) {
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(w*scale);
            canvas.height = Math.round(h*scale);
            const c = canvas.getContext('2d')!;
            c.fillStyle = 'white';
            c.fillRect(0,0,canvas.width,canvas.height);
            if (horizontal) { c.translate(0,canvas.height); c.rotate(-Math.PI/2); }
            c.drawImage(source,0,0,source.width*scale,source.height*scale);
            return canvas;
        }
        const thumb = portrait(Math.min(1,960/Math.max(w,h)));
        const info = inspectPaper(thumb.getContext('2d')!.getImageData(0,0,thumb.width,thumb.height).data,thumb.width,thumb.height);
        const box = trim && info.crop;
        const angle = (turns + (info.flip ? 2 : 0)) % 4;
        const enhance = brighten && info.enhance;
        if (!angle && !horizontal && !box && !enhance) return { file, info };
        // Use the bitmap directly for upright photos, avoiding another full-size buffer.
        const image = horizontal ? portrait(1) : source;
        const out = document.createElement('canvas');
        const width = box ? Math.ceil(w*Math.max(box.right-box.left,box.rightEnd-box.leftEnd)) : w;
        const height = box ? Math.ceil(h*(box.bottom-box.top)) : h;
        out.width = angle%2 ? height : width;
        out.height = angle%2 ? width : height;
        const c = out.getContext('2d')!;
        c.fillStyle = 'white';
        c.fillRect(0,0,out.width,out.height);
        c.translate(out.width/2,out.height/2);
        c.rotate(angle*Math.PI/2);
        c.translate(-width/2,-height/2);
        // Rectify tapered edges by resampling each row at its own horizontal scale.
        if (box) for (let y=0;y<height;y++) {
            const left = box.left + (box.leftEnd-box.left)*y/height;
            const right = box.right + (box.rightEnd-box.right)*y/height;
            c.drawImage(image,left*w,Math.floor(box.top*h)+y,(right-left)*w,1,0,y,width,1);
        } else c.drawImage(image,0,0);
        if (image instanceof HTMLCanvasElement) image.width = 0;
        if (enhance) for (let y=0;y<out.height;y+=128) {
            const pixels = c.getImageData(0,y,out.width,Math.min(128,out.height-y));
            for (let i=0;i<pixels.data.length;i++) if (i%4!==3)
                pixels.data[i] = (pixels.data[i]-32)*1.35+32;
            c.putImageData(pixels,0,y);
        }
        const blob = await new Promise<Blob|null>(resolve => out.toBlob(resolve,'image/jpeg',.94));
        if (!blob || blob.size > 10485760) throw Error();
        return { file: new File([blob],'receipt.jpg',{type:blob.type}), info };
    } finally { source.close(); }
}
