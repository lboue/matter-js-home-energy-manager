# Home Energy Manager (matter.js)

## Installation

1. In Home Assistant, open **Settings → Apps → App store**, then **⋮ → Repositories**.
2. Add `https://github.com/lboue/matter-js-home-energy-manager#home-assistant-app`.
3. Install **Home Energy Manager (matter.js)**. The image is built on your machine, which takes a few minutes.
4. Set the **Solar array** options, then start the app.
5. Open the web interface with **Open web UI** (`http://<home-assistant>:8080`).

## Matter devices

The app is its own Matter controller, on its own fabric, separate from the fabric of the Home Assistant Matter integration. To add a device that Home Assistant already controls:

1. In Home Assistant, open the device, then **Share device** to get a pairing code.
2. In the app, open **Devices → Add device** and enter the code.
3. On **Topology**, connect the device to the right handle (grid, solar input, battery, circuit or tariff).

## Options

| Option | Description |
|---|---|
| `httpPort` | Port of the web interface, REST API, WebSocket and MCP endpoint. The app uses the host network, so the port must be free on the host. If you change it, open the interface at the new port; the **Open web UI** button keeps 8080. |
| `solar` | Site and array for the forecast.solar forecast. `declination` is the tilt (0 = horizontal), `azimuth` is 0 for south, −90 for east and 90 for west, `kwp` is the peak power. |
| `matter.port` | Matter operational UDP port. Keep it different from the Matter Server's port (5540). |
| `matter.regulatoryCountryCode` | Two-letter country code sent during commissioning. |
| `mdns.hostname` | Answer for `<hostname>.local`. Empty by default, as Home Assistant already advertises the host. |

The time zone comes from Home Assistant. Data is stored in the app's `/data/hems` folder and included in Home Assistant backups.

## Limitations

- The web interface is not available in the sidebar (ingress): it uses absolute paths.
- Devices need to be shared with the app, as it does not use the Home Assistant Matter Server.
