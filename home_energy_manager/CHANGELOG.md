# Changelog

## 0.2.10

- A meter that puts its tariff on the same endpoint as its power measurement (as the Matter spec does, or a bridged LiXee ZLinky) can now be picked under **Tariff** and **Carbon Intensity** after it was set as the **Grid Sensor**, and the other way round.
- **Carbon Intensity** only lists Electrical Energy Tariff devices: the Matter spec publishes the Electrical Grid Conditions cluster from those, while Device Energy Management devices only read it.

## 0.2.9

- New diagnostic route to see what a device reports for one endpoint: `GET /api/devices/<nodeId>/endpoints/<endpoint>/state` lists its clusters, and `?behavior=energyEvse` shows the Energy EVSE cluster's state with a `soc` summary, to check whether an EV charger can report the car's state of charge (the **SoCReporting** feature and the **StateOfCharge** value).

## 0.2.8

- A new **EV Charger** slot under **Inputs** on the Home page. Pick the Electrical Sensor of your EVSE; only sensors that belong to an EV charger are listed. When it charges the car it counts as a load (with its solar/grid share and cost) but is never scheduled. A bidirectional (V2G) charger that feeds the house is counted as a supply that is neither solar nor grid, and costs nothing because its charge was already costed.
- The car's **state of charge** is read from the charger (Energy EVSE cluster), when the charger can read it from the vehicle. It shows on the EV Charger slot ("Car 78%") and on the Topology page, and is logged every minute. If you added the charger before this version, save the slot again so the app finds where the charger reports it.
- Endpoints of bridged devices (Matterbridge, for example) are now named after their bridged device instead of the bridge's aggregator, so an EVSE's sensor shows as **Evse** rather than **Matterbridge Aggregator**.
- Device types EVSE and Device Energy Management now show by name on the Devices page.

## 0.2.7

- On the Devices page, each endpoint now shows its Matter **TagList** (the Descriptor's semantic tags), for example **Electrical Measurement: AC** or **Number: Two**. Hover over a tag to see its raw ids. Press **Interview** on a device paired before this version to read its tags.

## 0.2.6

- On the Power page, moving the cursor over a power chart now shows a tooltip with the time and power at that minute, or **No data** where nothing was recorded.

## 0.2.5

- On the Home page, a device whose Matter subscription has failed is now shown in red with a **Not subscribed** badge, instead of green like a working device. The page checks again every 15 seconds, so the card turns green once the subscription is back.

## 0.2.4

- On the Topology page, a device that feeds power back into the house, such as a plug-in battery or micro-inverter on a circuit, is no longer shown as **Off**. Its link to the consumer unit now animates and shows its power.

## 0.2.3

- The HEM now reports its **Name** option to other Matter apps (as the controller's NodeLabel) instead of the generic "Home Energy Manager". A new name shows after the app restarts.

## 0.2.2

- Carbon intensity has its own **Carbon** tab, shown once a source is chosen under Carbon Intensity on the Home page: the intensity now, the CO₂ of today's grid import, and today's and tomorrow's chart. It was on the Forecast page, which needs a solar inverter.

## 0.2.1

- The app is rebuilt from the latest code on each update. 0.2.0 could install an older build from Docker's cache, without the carbon intensity changes.

## 0.2.0

- Grid carbon intensity: choose the device that publishes it under **Carbon Intensity** on the Home page (Electrical Grid Conditions cluster, on an Electrical Energy Tariff or Device Energy Management device). It is kept separate from the tariff, so your price source stays as it is.
- The intensity is recorded every 15 minutes, with the device's forecast for the hours to come. The Forecast page charts today and tomorrow and shows the CO₂ of today's grid import; the canvas shows the current value on a Carbon node.

## 0.1.2

- The Cost page text is larger and easier to read: labels, chart legends and axes, the tooltip, the by-load table and the note at the bottom.

## 0.1.1

- When no appliance can be linked to a load, the edit dialog now says why. **Linked appliance** lists only Matter dishwashers and washing machines, not plugs or meters.
- A note now says when the list of appliances fails to load.

## 0.1.0

- First release of the Home Energy Manager as a Home Assistant app.
- The image is 198 MB, down from 327 MB.
