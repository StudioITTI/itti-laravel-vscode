<?php

use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class {
	public function up(): void {
		Schema::create('assets', fn (Blueprint $table) => $table->string('code'));
	}
};
