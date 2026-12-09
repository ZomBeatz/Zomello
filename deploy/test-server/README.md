# A test server other people can join

For trying out a build with other people, on a small rented server. It's separate from your home network, so nothing personal is on it.

1. **Rent a small Linux server** (Debian 12 or Ubuntu 24.04, x86, 1 GB of memory is enough). Add your SSH key when you create it, and allow only ports 22, 80 and 443 in its firewall.
2. **Point a web address at it:** a DNS **A** record with the server's IP address. On Cloudflare, set it to **DNS only**.
3. **Put Zomello on it**, from this repository, on a computer with Docker:

   ```bash
   ./deploy/test-server/push.sh root@203.0.113.10 zomello-test.example.com
   ```

   The first time, it tells you how to create your admin account before the server goes on the internet. Then run it again.
4. **Invite people:** Admin > People > **Make a join link**.

Run the same command whenever you want to test a new build. Boards and accounts stay.

To stop paying and remove everything, delete the server at the company you rent it from.
