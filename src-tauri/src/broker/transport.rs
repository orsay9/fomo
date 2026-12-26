// 오류 원문에는 URL이나 네트워크 주소가 섞일 수 있어 타입과 표준 오류 종류만 본다.
use crate::domain::Failure;
use std::error::Error;
use std::io::{self, ErrorKind};

fn transport(reason: &'static str) -> Failure {
    Failure::new("TRANSPORT", reason)
}

pub(super) fn send_error(error: reqwest::Error) -> Failure {
    if error.is_builder() {
        return Failure::new("BROKER", "INVALID_REQUEST");
    }
    if error.is_dns() {
        return transport("DNS_FAILED");
    }
    if error.is_timeout() {
        return transport(if error.is_connect() {
            "CONNECT_TIMEOUT"
        } else {
            "REQUEST_TIMEOUT"
        });
    }
    let fallback = if error.is_connect() {
        "CONNECT_FAILED"
    } else {
        "SEND_FAILED"
    };
    cause(&error, fallback)
}

pub(super) fn read_error(error: io::Error) -> Failure {
    cause(&error, "RESPONSE_READ_FAILED")
}

fn cause(mut error: &(dyn Error + 'static), fallback: &'static str) -> Failure {
    loop {
        if let Some(io) = error.downcast_ref::<io::Error>() {
            let reason = match io.kind() {
                ErrorKind::ConnectionRefused => Some("CONNECTION_REFUSED"),
                ErrorKind::ConnectionReset => Some("CONNECTION_RESET"),
                ErrorKind::ConnectionAborted | ErrorKind::BrokenPipe | ErrorKind::NotConnected => {
                    Some("CONNECTION_CLOSED")
                }
                ErrorKind::UnexpectedEof => Some("INCOMPLETE_RESPONSE"),
                ErrorKind::NetworkUnreachable
                | ErrorKind::HostUnreachable
                | ErrorKind::NetworkDown => Some("NETWORK_UNREACHABLE"),
                ErrorKind::TimedOut => Some("RESPONSE_TIMEOUT"),
                _ => None,
            };
            if let Some(reason) = reason {
                return transport(reason);
            }
            if let Some(inner) = io.get_ref() {
                error = inner;
                continue;
            }
        }
        if error.is::<native_tls::Error>() {
            return transport("TLS_FAILED");
        }
        if let Some(err) = error.downcast_ref::<hyper::Error>() {
            if err.is_incomplete_message() {
                return transport("INCOMPLETE_RESPONSE");
            }
            if err.is_closed() {
                return transport("CONNECTION_CLOSED");
            }
            if err.is_parse() {
                return transport("HTTP_PROTOCOL_ERROR");
            }
        }
        if error
            .downcast_ref::<reqwest::Error>()
            .is_some_and(reqwest::Error::is_timeout)
        {
            return transport("RESPONSE_TIMEOUT");
        }
        let Some(next) = error.source() else {
            return transport(fallback);
        };
        error = next;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::broker::{client_builder, send_observed, IDLE_TIMEOUT};
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::time::Duration;

    #[test]
    fn io_failure_reasons_do_not_expose_raw_messages() {
        for (kind, expected) in [
            (ErrorKind::TimedOut, "RESPONSE_TIMEOUT"),
            (ErrorKind::ConnectionRefused, "CONNECTION_REFUSED"),
            (ErrorKind::ConnectionReset, "CONNECTION_RESET"),
            (ErrorKind::UnexpectedEof, "INCOMPLETE_RESPONSE"),
            (ErrorKind::BrokenPipe, "CONNECTION_CLOSED"),
            (ErrorKind::NetworkDown, "NETWORK_UNREACHABLE"),
            (ErrorKind::Other, "RESPONSE_READ_FAILED"),
        ] {
            let inner = io::Error::new(kind, "private");
            assert_eq!(read_error(io::Error::other(inner)), transport(expected));
        }
    }

    #[test]
    #[ignore = "로컬 HTTP 서버에서 실제 30초 유휴 만료를 검증"]
    fn idle_connection_expires_and_disconnect_is_not_retried() {
        assert_eq!(IDLE_TIMEOUT, Duration::from_secs(30));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let mut first = None;
            for times in [2, 1] {
                let (socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut stream = BufReader::new(socket);
                for _ in 0..times {
                    loop {
                        let mut line = String::new();
                        assert_ne!(stream.read_line(&mut line).unwrap(), 0);
                        if line == "\r\n" {
                            break;
                        }
                    }
                    if times == 2 {
                        stream
                            .get_mut()
                            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}")
                            .unwrap();
                    }
                }
                if times == 2 {
                    first = Some(stream);
                }
            }
            drop(first);
            listener
        });
        let client = client_builder().build().unwrap();
        let request = || send_observed(client.get(&url), &mut None, None);
        for _ in 0..2 {
            assert_eq!(request().unwrap().as_slice(), b"{}");
        }
        std::thread::sleep(IDLE_TIMEOUT + Duration::from_secs(1));
        let failure = request().unwrap_err();
        assert_eq!(failure.code, "TRANSPORT");
        assert!(matches!(
            failure.reason,
            "INCOMPLETE_RESPONSE" | "CONNECTION_CLOSED" | "CONNECTION_RESET"
        ));
        let listener = server.join().unwrap();
        listener.set_nonblocking(true).unwrap();
        assert_eq!(listener.accept().unwrap_err().kind(), ErrorKind::WouldBlock);
    }
}
