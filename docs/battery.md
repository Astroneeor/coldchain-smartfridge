Short answer: on 3 AAA batteries with the ESP32 always on, it won't last an 80-hour trip. A 10,000 mAh power bank can, as long as Wi-Fi isn't on the whole time. These are rough estimates; a cheap USB power meter will give you the real draw.

**Estimated current draw**

| Part | Approx. draw |
|---|---|
| ESP32 awake, Wi-Fi off | 40–50 mA (about 20–30 mA at 80 MHz) |
| ESP32 with Wi-Fi network always on | 100–130 mA (the radio never sleeps in this mode) |
| 3× DS18B20 sensors | basically 0 (about 1 mA for 0.2 s per reading) |
| LCD | 16×2 with backlight: 20–30 mA · no backlight: 1–2 mA · small OLED: 10–20 mA · e-paper: about 0 |
| Dev board extras (USB chip, power LED, regulator) | 5–10 mA |

**How long it would last**

| Setup | Draw | 3× AAA (about 700 mAh usable) | 10,000 mAh power bank (about 6,000 mAh usable at 5 V) |
|---|---|---|---|
| Wi-Fi always on + backlit LCD | about 165 mA | **about 4 h** | **about 36 h** |
| Wi-Fi only when the button is held (how the firmware works now) + backlit LCD | about 85 mA | **about 8 h** | **about 70 h** |
| Same, but LCD backlight off or e-paper, CPU at 80 MHz | about 35–45 mA | about 16–20 h | **about 5–7 days** |
| ESP32 deep sleep between readings, no timer chip needed | under 5 mA on a bare module (dev boards are higher) | days | weeks |

Why the usable numbers are lower than the labels:
- **AAA batteries:** they're rated around 1,000–1,200 mAh, but at 100 mA you get much less. The regulator also stops working once the pack drops to about 3.5 V, so you only get roughly 600–800 mAh.
- **Power bank:** the 10,000 mAh is measured at the internal cell's 3.7 V. After converting to 5 V you get roughly 6,000–6,500 mAh.

**Things that will catch you out**
1. **The box is cold.** At 2–8 °C, AAA batteries lose noticeable capacity, and lithium power banks lose some too. Plan for 10–20% less than the table.
2. **Power banks switch themselves off at low draw.** Many shut down when the load stays under about 50–100 mA, because they assume nothing is plugged in. The more you save power, the more likely this is. Look for one with a "low-current" or "always-on" mode, or test the one you have for a full day.
3. **Leaving Wi-Fi on is the single biggest drain.** Keep it on only when the button is held, which is how the firmware already works. It also turns itself off after 10 minutes idle.
4. **The LCD backlight is the second biggest.** Turn it on only on a button press, or use e-paper, which holds the image with no power.

**What I'd do**
- **For now:** use the power bank, keep Wi-Fi on the button, and keep the LCD backlight off or on a timeout. An 80-hour trip should be fine.
- **If you want the batteries back:** you don't need the TPL5110 timer chip. The ESP32's own deep sleep can wake it every 2 minutes. That's a firmware change, and it gets most of the timer's savings. The bare module draws microamps in deep sleep, but dev-board parts like the USB chip and power LED keep drawing a few mA, so a custom board or removing those parts helps.
- **If you stay always-on with batteries:** use 3× AA (about 2,500 mAh) or a lithium 18650 cell. AAA is too small.