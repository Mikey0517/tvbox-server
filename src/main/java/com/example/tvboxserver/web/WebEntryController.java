package com.example.tvboxserver.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * 网页版入口：静态资源在 classpath:/static/m/，Spring 的 welcome page 只认根路径，
 * 所以这里把 /m 和 /m/ 都导到 index.html。
 */
@Controller
public class WebEntryController {

    @GetMapping({"/m", "/m/"})
    public String index() {
        return "redirect:/m/index.html";
    }
}
