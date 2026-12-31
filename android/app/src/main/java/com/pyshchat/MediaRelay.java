package com.pyshchat;

import java.io.Closeable;
import java.io.IOException;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** ICE port pairs for admitted room members. No SDP, ICE passwords or media keys. */
final class MediaRelay implements Closeable {
    interface Access { boolean allowed(String id); }
    private final Access access;
    private final List<Pair> pairs = new ArrayList<>();
    private boolean closed;
    private volatile long lastMedia;

    MediaRelay(Access access) { this.access = access; }
    private static long now() { return TimeUnit.NANOSECONDS.toMillis(System.nanoTime()); }
    boolean busy() { return now() - lastMedia < 2500 && lastMedia != 0; }

    // Return the ingress for the OTHER side, to advertise in our outgoing SDP.
    synchronized int reserve(String self, String peer, String id, String ufrag, InetAddress source)
            throws IOException {
        if (closed || self.equals(peer) || !access.allowed(self) || !access.allowed(peer)
                || !id.matches("[a-z0-9-]{8,80}") || !ufrag.matches("[a-zA-Z0-9+/]{4,256}"))
            throw new IllegalArgumentException();
        int count = 0;
        Pair found = null;
        for (Pair p : pairs) {
            Side side = p.side(self);
            if (side == null) continue;
            if (side.address != null) count++;
            if (p.id.equals(id) && p.other(side).user.equals(peer)) found = p;
        }
        if (found == null) {
            if (pairs.size() >= 12 || count >= 3) throw new IOException("Relay busy");
            found = new Pair(id, self, peer);
            pairs.add(found);
            found.start();
        }
        Side side = found.side(self);
        if (side.address != null) {
            if (!side.address.equals(source) || !side.ufrag.equals(ufrag)) throw new IOException();
        } else {
            if (count >= 3) throw new IOException();
            side.ufrag = ufrag;
            side.address = source;
            if (found.other(side).address != null) found.ready = now() + 450;
        }
        return found.other(side).socket.getLocalPort();
    }

    synchronized void revoke(String user) {
        for (Pair p : new ArrayList<>(pairs)) if (p.side(user) != null) drop(p);
    }
    private synchronized void drop(Pair p) {
        pairs.remove(p);
        p.a.socket.close();
        p.b.socket.close();
    }
    public synchronized void close() {
        closed = true;
        for (Pair p : new ArrayList<>(pairs)) drop(p);
    }

    private static final class Side {
        final String user;
        final DatagramSocket socket;
        InetAddress address;
        String ufrag;
        volatile SocketAddress endpoint;
        Side(String user) throws IOException {
            this.user = user;
            socket = new DatagramSocket(0);
            socket.setSoTimeout(1000);
        }
    }

    private final class Pair {
        final String id;
        final Side a, b;
        volatile long ready = Long.MAX_VALUE;
        Pair(String id, String first, String second) throws IOException {
            this.id = id;
            a = new Side(first);
            try { b = new Side(second); }
            catch (IOException e) { a.socket.close(); throw e; }
        }
        Side side(String user) { return a.user.equals(user) ? a : b.user.equals(user) ? b : null; }
        Side other(Side side) { return side == a ? b : a; }
        void start() {
            new Thread(() -> pump(a,b), "ice-a").start();
            new Thread(() -> pump(b,a), "ice-b").start();
        }
        void pump(Side from, Side to) {
            byte[] buf = new byte[2049];
            DatagramPacket packet = new DatagramPacket(buf,buf.length);
            long last = now(), window = last;
            int packets = 0;
            try {
                while (!from.socket.isClosed()) {
                    long time = now();
                    if (time - last > 35000) break;
                    if (time - window >= 1000) {
                        if (!access.allowed(from.user) || !access.allowed(to.user)) break;
                        window = time;
                        packets = 0;
                    }
                    packet.setLength(buf.length);
                    try { from.socket.receive(packet); }
                    catch (SocketTimeoutException timeout) { continue; }
                    int len = packet.getLength();
                    if (now() < ready || len < 12 || len > 2048 || !packet.getAddress().equals(from.address)) continue;
                    if (from.endpoint == null) {
                        if (!binding(buf,len,to.ufrag + ":" + from.ufrag)) continue;
                        from.endpoint = packet.getSocketAddress();
                    }
                    if (!packet.getSocketAddress().equals(from.endpoint) || ++packets > 900) continue;
                    int first = buf[0] & 255;
                    if (!(first < 4 || (first >= 20 && first <= 63) || (first >= 128 && first <= 191))) continue;
                    last = now();
                    if (to.endpoint == null) continue;
                    if (first >= 128) lastMedia = last;
                    packet.setSocketAddress(to.endpoint);
                    to.socket.send(packet);
                }
            } catch (IOException ignored) {
                // A revocation or room shutdown closes both sockets.
            } finally { drop(this); }
        }
    }
    private static int word(byte[] b, int i) { return (b[i] & 255) * 256 + (b[i+1] & 255); }
    private static boolean binding(byte[] b, int length, String expected) {
        if (length < 20 || word(b,0) != 1 || word(b,2) != length - 20 ||
                word(b,4) != 0x2112 || word(b,6) != 0xa442) return false;
        for (int i = 20; i + 4 <= length;) {
            int size = word(b,i+2);
            if (i + 4 + size > length) return false;
            if (word(b,i) == 6)
                return expected.equals(new String(b,i+4,size,StandardCharsets.US_ASCII));
            i += 4 + ((size + 3) & ~3);
        }
        return false;
    }
}
