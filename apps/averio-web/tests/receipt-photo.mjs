import assert from 'node:assert/strict';

export async function verifyReceiptPhoto(page, dialog, copy) {
    const region = dialog.getByRole('region', { name: copy.imageAlt, exact: true });
    const image = region.getByRole('img');
    await image.evaluate(image => image.decode());
    const dimensions = () => region.evaluate(element => ({
        width: element.scrollWidth, height: element.scrollHeight,
        clientWidth: element.clientWidth, clientHeight: element.clientHeight,
        left: element.scrollLeft, top: element.scrollTop,
    }));
    for (const degrees of [90, 180, 270, 0]) {
        await dialog.getByRole('button', { name: copy.rotateRight, exact: true }).click();
        await page.waitForFunction(({ image, degrees }) => image.style.transform.includes('rotate(' + degrees + 'deg)'), { image: await image.elementHandle(), degrees });
        const bounds = await dimensions();
        const expectedRatio = degrees % 180 ? 3 : 1 / 3;
        assert.ok(Math.abs(bounds.width / bounds.height - expectedRatio) < 0.02, 'Rotation swaps the complete scrollable bounds.');
        const rects = await region.evaluate(element => {
            const photo = element.querySelector('img').getBoundingClientRect();
            const canvas = element.firstElementChild.getBoundingClientRect();
            return { left: photo.left - canvas.left, top: photo.top - canvas.top, width: photo.width - canvas.width, height: photo.height - canvas.height };
        });
        for (const delta of Object.values(rects)) assert.ok(Math.abs(delta) < 1, 'Every rotated image edge stays within its scrollable canvas.');
    }
    await dialog.getByRole('button', { name: copy.rotateLeft, exact: true }).click();
    assert.match(await image.getAttribute('style'), /rotate\(270deg\)/);
    await dialog.getByRole('button', { name: copy.rotateRight, exact: true }).click();
    await region.evaluate(element => { element.scrollLeft = 0; element.scrollTop = 0; });
    const box = await region.boundingBox();
    const x = box.x + box.width * 0.75;
    const y = box.y + Math.min(box.height * 0.75, 150);
    await page.mouse.move(x, y);
    assert.equal(await region.evaluate(element => getComputedStyle(element).cursor), 'grab');
    await page.mouse.down();
    assert.equal(await region.evaluate(element => getComputedStyle(element).cursor), 'grabbing');
    await page.mouse.move(x - 60, y - 60, { steps: 4 });
    const dragged = await dimensions();
    assert.ok(dragged.left >= 55 && dragged.top >= 55, 'Mouse dragging pans in both directions.');
    // Pointer capture keeps dragging active even when the mouse leaves the photo.
    await page.mouse.move(box.x - 20, box.y - 20);
    await page.mouse.up();
    await page.waitForFunction(element => getComputedStyle(element).cursor === 'grab', await region.elementHandle());
    assert.equal(await region.evaluate(element => getComputedStyle(element).cursor), 'grab');
    const released = await dimensions();
    await page.mouse.move(x, y);
    assert.deepEqual(await dimensions(), released, 'Moving after release cannot keep panning.');
    await region.evaluate(element => { element.scrollLeft = 0; element.scrollTop = 0; });
    await region.focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(element => element.scrollTop > 0, await region.elementHandle());
    // Native touch scrolling remains available: touch pointers must not be captured.
    await region.dispatchEvent('pointerdown', { pointerType: 'touch', pointerId: 7, button: 0, clientX: x, clientY: y });
    assert.equal(await region.evaluate(element => element.hasPointerCapture(7)), false);
}
