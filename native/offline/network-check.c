#include <sys/socket.h>
#include <netinet/in.h>
#include <unistd.h>
#include <errno.h>
#include <stdio.h>

// No packets are sent: UDP connect only assigns a peer. An unrestricted
// process succeeds even without an Internet connection, so this fails closed.
int main(void) {
  for (int familyIndex = 0; familyIndex < 2; familyIndex++) {
    int family = familyIndex ? AF_INET6 : AF_INET;
    int fd = socket(family, SOCK_DGRAM, 0);
    if (fd < 0) return 1;
    struct sockaddr_in v4 = { .sin_len = sizeof(v4), .sin_family = AF_INET,
      .sin_port = htons(9), .sin_addr.s_addr = htonl(INADDR_LOOPBACK) };
    struct sockaddr_in6 v6 = { .sin6_len = sizeof(v6), .sin6_family = AF_INET6,
      .sin6_port = htons(9), .sin6_addr = IN6ADDR_LOOPBACK_INIT };
    const struct sockaddr *address = familyIndex ? (void *)&v6 : (void *)&v4;
    socklen_t length = familyIndex ? sizeof(v6) : sizeof(v4);
    int result = connect(fd, address, length);
    int denied = result == -1 && (errno == EPERM || errno == EACCES);
    close(fd);
    if (!denied) { fprintf(stderr, "Offline network restriction missing\n"); return 1; }
    fd = socket(family, SOCK_STREAM, 0);
    if (fd < 0) return 1;
    result = connect(fd, address, length);
    denied = result == -1 && (errno == EPERM || errno == EACCES);
    close(fd);
    if (!denied) { fprintf(stderr, "Offline TCP restriction missing\n"); return 1; }
    fd = socket(family, SOCK_STREAM, 0);
    if (fd < 0) return 1;
    v4.sin_port = 0;
    v6.sin6_port = 0;
    result = bind(fd, address, length);
    denied = result == -1 && (errno == EPERM || errno == EACCES);
    close(fd);
    if (!denied) { fprintf(stderr, "Offline listener restriction missing\n"); return 1; }
  }
  return 0;
}
