/* family-shared config/libraries.js - WRITTEN BY tools/vendor.py, do not edit by hand.
   Every outside library the family sites use: its pinned version, the folder of its checked copy (inside a site's shared/
   folder) and the sha384 integrity value of each file. core/signin.js loads Firebase with these values; pages put the same
   values on their <script> tags. Called by: core/signin.js and each site's pages. */
self.FAMILY_LIBS = {
  "firebase": {
    "version": "10.12.2",
    "path": "vendor/firebase/10.12.2/",
    "files": {
      "firebase-app-compat.js": "sha384-AQ3POAMqIhwS81FrUH95ekxqBZHeP5tG2JfEL3+7GuTtfRLWnrRh32UxwzM+//A9",
      "firebase-auth-compat.js": "sha384-TnlRYaR4JYz/lpaGuaiU61PjNberSA4vjLjtF+oRC/IkohkJqnWxw5EmDSOt1vA1",
      "firebase-database-compat.js": "sha384-1/m+A1jVWbD3yiK3/vtFvm1+LjK1WLpSoDY+Kaxppwn/yP9BVSgdHTNQVOjrzUO5"
    }
  },
  "babylonjs": {
    "version": "9.40.0",
    "path": "vendor/babylonjs/9.40.0/",
    "files": {
      "babylon.js": "sha384-mdnVsGJ6suVHrFvTeLjfryAQIDQon85SwJnFnIYop1mb0jmeURr46W+fUfFtBg41"
    }
  },
  "three": {
    "version": "0.160.0",
    "path": "vendor/three/0.160.0/",
    "files": {
      "build/three.module.js": "sha384-61S/Nu32S3E5+n+KpCOTb2eRYps6fVKm+9Gz1QBvSePFthb46f063Aa/qe/lykFZ",
      "examples/jsm/controls/OrbitControls.js": "sha384-qlO/ZugKPxAQUAvTlQoo0QECzxJIJySZmCF/DHdb2Xn/hHndFwX/vfUAC9Hbk6LP",
      "examples/jsm/exporters/STLExporter.js": "sha384-asFNg7wL3Pl1xb8Wnx91cfhJVpmwKWIfOBKZaXNqPDWTLajmNiNQWXd5sP71UzcR",
      "examples/jsm/loaders/GLTFLoader.js": "sha384-oxY9vSeh7Mrt5WmhN8xfWoDRnmoW9krEiRBY7vJKaK90jMUidM0fhbUwcblpBgTu",
      "examples/jsm/loaders/STLLoader.js": "sha384-iUykpV7CnAlHYQ2KS0JYVxQcsk6JdCjM1k3R0BuPqwd5p2g2A8HioqUrteJrWZKo",
      "examples/jsm/utils/BufferGeometryUtils.js": "sha384-jHGXS4+FuVOBnZkNme2ury3Ccg5DWDLYK22xX/WGdZCZsjRM4J+3n6Qc4CXx1Hjf",
      "examples/jsm/loaders/3MFLoader.js": "sha384-sNjxdNRfLxV9LoIjoBMFcSybGWMwumlLlc9xWNOXUrycuDCJJ7NCMEcbSdWwI4r1",
      "examples/jsm/libs/fflate.module.js": "sha384-snNAi9XXYJRekU4SDTRWA1r1x/wKnErG2M27uvwQB1fd75zxIe1wC2PeBTl1+/Yy"
    }
  },
  "pdfjs-dist": {
    "version": "4.10.38",
    "path": "vendor/pdfjs-dist/4.10.38/",
    "files": {
      "build/pdf.min.mjs": "sha384-+0ti2moQlmLN7WZHE2RHIf5lV8hHxhxEalN0il3YZceG26fUPyOkR0hp9daxk1i7",
      "build/pdf.worker.min.mjs": "sha384-ToeVvShCxKc6CEvhHeMt0Q8A06pSPDbAlngO9nokrDmh914gk/pYd0N7D0a4Lz2o"
    }
  }
};
