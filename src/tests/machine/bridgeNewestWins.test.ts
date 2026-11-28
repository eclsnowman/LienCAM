import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const csc = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')

// Runs on the machine seat, compiling the actual shipping writer against
// SimUC100. The gate represents a stalled writer; readers need no timing race.
const harness = `
using System; using System.IO; using System.Net; using System.Net.Sockets;
using System.Reflection; using System.Text;
namespace LienCAM { static class DroOutboxHarness {
  static byte[] Read(NetworkStream net, int n) {
    var b = new byte[n]; int at = 0;
    while (at < n) { int got = net.Read(b, at, n-at); if (got == 0) throw new Exception("EOF"); at += got; }
    return b;
  }
  static string Frame(NetworkStream net) {
    var h = Read(net, 2); int n = h[1] & 127;
    if (n == 126) { var e = Read(net, 2); n = (e[0] << 8) | e[1]; }
    return Encoding.UTF8.GetString(Read(net, n));
  }
  public static void Main() {
    var listener = new TcpListener(IPAddress.Loopback, 0); listener.Start();
    using (var client = new TcpClient()) {
      client.Connect(IPAddress.Loopback, ((IPEndPoint)listener.LocalEndpoint).Port);
      using (var server = listener.AcceptTcpClient()) {
        var ws = new WsFrames(server.GetStream());
        object gate = typeof(WsFrames).GetField("outboxGate", BindingFlags.NonPublic | BindingFlags.Instance).GetValue(ws);
        // The fallback makes the exact test run on the original FIFO as a negative control.
        var status = typeof(WsFrames).GetMethod("SendStatus") ?? typeof(WsFrames).GetMethod("SendText");
        lock (gate) {
          ws.SendText("reply-0");
          for (int i = 0; i < 600; i++) {
            status.Invoke(ws, status.Name == "SendStatus"
              ? new object[] { "status-" + i, (double)i } : new object[] { "status-" + i });
            if (i == 200) ws.SendText("console-1");
            if (i == 400) ws.SendText("alarm-2");
          }
          // A pusher can serialize its older read after queryStatus queued a newer one.
          if (status.Name == "SendStatus") status.Invoke(ws, new object[] { "status-old", 598.0 });
        }
        client.ReceiveTimeout = 2000;
        for (int i = 0; i < 4; i++) Console.WriteLine("FRAME=" + Frame(client.GetStream()));
        Console.WriteLine("TAIL=" + client.Client.Poll(100000, SelectMode.SelectRead));
        ws.CloseOutbox();
      }
    }
    listener.Stop();
  }
}}
`

it.skipIf(process.platform !== 'win32' || !existsSync(csc))('sends only the newest queued status before the ordered non-status FIFO', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dro-outbox-'))
  try {
    const source = join(dir, 'Harness.cs'), exe = join(dir, 'Harness.exe')
    writeFileSync(source, harness)
    const bridge = resolve('pendant/uccnc-bridge')
    const sim = resolve('src/tests/fixtures/NATIVE-PROBE-REHEARSAL')
    execFileSync(csc, ['/nologo', '/unsafe', `/out:${exe}`, '/main:LienCAM.DroOutboxHarness',
      ...['Bridge.cs', 'Machine.cs', 'Json.cs', 'Vfd.cs'].map(file => join(bridge, file)),
      join(sim, 'SimUC100.cs'), join(sim, 'SimUC100Api.cs'), source], { stdio: 'pipe' })
    const output = execFileSync(exe, [], { encoding: 'utf8', timeout: 10000 })
    expect(output.split(/\r?\n/).filter(line => line.startsWith('FRAME=')))
      .toEqual(['FRAME=status-599', 'FRAME=reply-0', 'FRAME=console-1', 'FRAME=alarm-2'])
    expect(output).toContain('TAIL=False')
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
})
