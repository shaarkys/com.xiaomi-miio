# Xiaomi X20+ connection recovery

## What the v3.5.66 report shows

Both MIoT and MIoT MAX pairing tests received a handshake. Neither received an authenticated `miIO.info` reply within the single two-second attempt. The token passed the format check. A wrong token, the wrong device at that address, or a dropped or delayed reply can look the same. The report does not identify the firmware or establish why the replies were missing.

The existing MAX device separately logged 94 main-read timeouts and 85 polling starts with both models unknown. Its name alone cannot identify the hardware. The installed miio 0.15.6 library catches enrichment errors in `lib/network.js` and can return a generic device after a handshake. The app then marked it available and used the d109gl fallback status property (2/2). The X20+ mapping uses 2/1. This explains the false availability and fallback selection. It does not explain the missing authenticated reply during pairing.

## Local reproduction

Run `node --test test/connection-diagnostic-transport.test.js test/wifi-pairing-diagnostics.test.js test/wifi-device-lifecycle.test.js test/vacuum-xiaomi-max-base-station.test.js test/vacuum-xiaomi-max-resilience.test.js`. The UDP fixture uses loopback only. It simulates a dropped first response and a wrong token. The Homey and vacuum tests use simulated connections and timers.

New MIoT and MAX pairings use the model from the authenticated reply, with two attempts for the information request. Existing MAX devices can poll using a known model even when the information command is silent. Without a known model the driver retries identification before selecting properties. It saves a detected model after a successful status read and runs the applicable additive capability migrations.

MAX keeps polling through two failed main reads. A third failure triggers a separate connection check and schedules a reconnect. The delays are 1, 2, 4, 8 and then 10 minutes per failed cycle. A successful main read resets the delay. Changing connection settings starts a new attempt without waiting for the timer.

If the shared miio handshake times out, MAX tries one isolated connection. This handles a changed IP when miio still routes the vacuum’s device ID to an earlier address. The loopback test also checks an authenticated property read on that connection. A queued or partially completed property read stops if the connection changes.

## Homey smoke test for the next TEST build

1. Keep the existing MAX device. Record its capabilities and one existing status Flow. Open Repair and run the connection test. Record the three results without sharing the token.
2. On a test setup, try adding the X20+ with each vacuum driver. Check an unreachable address and then the correct IP with an incorrect test token. Expect distinct messages and no option to finish pairing. Use the current token to check successful identification, then cancel to avoid a duplicate.
3. On an existing test device with a missing model, check that an unanswered information request leaves it unavailable and preserves its capabilities. Confirm one reconnect timer, increasing delays and no guessed d109gl reads.
4. Correct the IP or token in Advanced Settings during backoff. Confirm a fresh connection, a valid 2/1 status, a single saved c102gl model and one base-station status capability. Verify battery, state and the existing Flow. Restart the app and confirm one polling loop without duplicate migration.
5. Interrupt local connectivity for three polls, then restore it without editing settings. Confirm automatic recovery and a one-minute delay on the next failed cycle.

## Pending TEST changelog

Improved Xiaomi vacuum pairing and X20+ recovery with clearer connection errors, automatic model detection and progressively longer retries.

## Dutch support reply draft

Bedankt voor je rapport. Homey kreeg bij beide verbindingstests een eerste antwoord, maar geen antwoord op het verzoek met het token. Dat kan aan het token liggen, maar ook aan de lokale verbinding. De oudere installatie-instructies komen mogelijk niet meer overeen met jouw versie van Xiaomi Home.

Laat de bestaande stofzuiger in Homey staan, zodat je Flows behouden blijven. Controleer in je router of het IP-adres nog bij de X20+ hoort. Controleer ook of Homey en de stofzuiger elkaar via het lokale netwerk mogen bereiken. Open daarna in Homey de instellingen van de stofzuiger en kies Repareren → Test connection.

Kun je de drie testresultaten, de firmwareversie van de stofzuiger en de versie van Xiaomi Home doorgeven? Vermeld ook of je Android of iOS gebruikt en bij welke stap de instructies afwijken. Deel je token of wachtwoord niet.
