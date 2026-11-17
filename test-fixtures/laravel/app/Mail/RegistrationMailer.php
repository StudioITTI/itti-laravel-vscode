<?php

namespace App\Mail;

class RegistrationMailer {
	public function __construct(private readonly MailTemplateRenderer $renderer) {
	}

	public function send(): void {
		$this->renderer->render('welcome', ['user_name' => 'x']);
		$code = 'welcome';
		app(MailTemplateRenderer::class)->render($code, ['nope' => 1]);
		$this->other->render('not_a_mail');
	}
}
