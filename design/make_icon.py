from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent.parent
icon = Image.new('RGBA', (256, 256))
draw = ImageDraw.Draw(icon)
draw.rounded_rectangle((0, 0, 255, 255), radius=64, fill='#213c30')
for x, top, bottom in ((17, 28, 36), (27, 21, 43), (37, 16, 48), (47, 28, 36)):
    draw.rounded_rectangle((x * 4 - 10, top * 4 - 10, x * 4 + 10, bottom * 4 + 10), radius=10, fill='#e8efb3')
icon.save(root / 'design' / 'Voxloom.ico', sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
