package com.pyshchat;

import java.net.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

public class MediaRelayCheck {
    static final InetAddress local = InetAddress.getLoopbackAddress();
    static byte[] check(String username) {
        byte[] name = username.getBytes(StandardCharsets.US_ASCII);
        ByteBuffer data = ByteBuffer.allocate(24 + ((name.length+3)&~3));
        data.putShort((short)1).putShort((short)(data.capacity()-20)).putInt(0x2112a442);
        data.position(20);
        data.putShort((short)6).putShort((short)name.length).put(name);
        return data.array();
    }
    static void send(DatagramSocket socket, int port, byte[] bytes) throws Exception {
        socket.send(new DatagramPacket(bytes, bytes.length, local, port));
    }
    static void expect(DatagramSocket socket, byte[] expected) throws Exception {
        DatagramPacket packet = new DatagramPacket(new byte[256],256);
        try {
            socket.receive(packet);
            if (!Arrays.equals(expected, Arrays.copyOf(packet.getData(),packet.getLength())))
                throw new AssertionError("Unexpected packet");
        } catch (SocketTimeoutException e) { if (expected!=null) throw e; }
    }
    public static void main(String[] args) throws Exception {
        try (MediaRelay r = new MediaRelay(id -> id.equals("a") || id.equals("b"));
             DatagramSocket a = new DatagramSocket(); DatagramSocket b = new DatagramSocket();
             DatagramSocket stranger = new DatagramSocket()) {
            b.setSoTimeout(350);
            a.setSoTimeout(350);
            String id = "sample-01";
            try { r.reserve("a","c",id,"aaaa",local); throw new AssertionError(); }
            catch (IllegalArgumentException expected) {}
            int toB = r.reserve("a","b",id,"aaaa",local);
            int toA = r.reserve("b","a",id,"bbbb",local);
            Thread.sleep(500);
            byte[] data = new byte[128];
            data[0]=(byte)128;
            data[1]=100;
            send(a,toA,check("bbbb:aaaa"));
            send(b,toB,check("aaaa:xxxx"));
            send(b,toB,data);
            expect(a,null);
            send(b,toB,check("aaaa:bbbb"));
            expect(a,check("aaaa:bbbb"));
            send(stranger,toA,data);
            expect(b,null);
            send(a,toA,data);
            expect(b,data);
            send(b,toB,data);
            expect(a,data);
            r.revoke("a");
            send(a,toA,data);
            expect(b,null);
            System.out.println("Media relay: membership, ICE, source pin, opaque forwarding and revocation OK");
        }
    }
}