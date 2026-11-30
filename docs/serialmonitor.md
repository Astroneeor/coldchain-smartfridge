Yes, you can, just not at the same moment as me. Only one program can have the serial port (`/dev/ttyUSB0`) open at a time. I'm using it right now to read the pin-probe results, and I'll need it again to flash the real firmware. If you open a monitor in VS Code in the meantime, either yours fails with "port busy", or my reading or flashing fails because your monitor has the port.

**Once I say I'm done with the port:**
- **In VS Code**, with the PlatformIO extension, click the 🔌 plug icon (Serial Monitor) in the bottom status bar. Set the speed to 115200.
- **In a terminal**: `cd ~/Work/coldchain-monitor/firmware && pio device monitor`

**Close the monitor before you ask me to flash or read the board again**, or the upload will fail.

**Heads-up on what you'd see right now:** the board isn't running her firmware or the cold-chain firmware at the moment. It's running the temporary pin-finder. That prints the I2C devices it finds and their pins once at startup and then goes quiet; press the board's EN/reset button to run it again. Her original firmware is backed up and can be restored exactly. After I flash the real firmware, the monitor shows a reading every interval, and you can type `h` for the command list.